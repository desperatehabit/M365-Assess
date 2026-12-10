package portal

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"runtime"
	"strings"
	"time"
)

// maxResponseBytes caps how much of a portal response the agent reads.
const maxResponseBytes = 1 << 20

// defaultTimeout bounds one request, connection included.
const defaultTimeout = 30 * time.Second

// ErrInsecureURL is returned for a portal URL that is not HTTPS.
var ErrInsecureURL = errors.New("portal: the portal URL must use https")

// APIError is a non-success response from the portal.
type APIError struct {
	Status        int
	Code          string
	Message       string
	CorrelationID string
}

func (e *APIError) Error() string {
	msg := fmt.Sprintf("portal returned HTTP %d", e.Status)
	if e.Code != "" {
		msg += " (" + e.Code + ")"
	}
	if e.Message != "" {
		msg += ": " + e.Message
	}
	if e.CorrelationID != "" {
		msg += " [correlation " + e.CorrelationID + "]"
	}
	return msg
}

// Unauthorized reports whether the portal rejected the credential: an invalid,
// expired or exhausted enrolment token, or a revoked agent secret.
func (e *APIError) Unauthorized() bool {
	return e.Status == http.StatusUnauthorized || e.Status == http.StatusForbidden
}

// IsUnauthorized reports whether err is a credential rejection.
func IsUnauthorized(err error) bool {
	var apiErr *APIError
	return errors.As(err, &apiErr) && apiErr.Unauthorized()
}

// Options configures a Client.
type Options struct {
	// CACertFile is an optional PEM bundle trusted in addition to the system
	// roots, for a portal served with a private certificate authority.
	CACertFile string
	// Timeout overrides the per-request timeout.
	Timeout time.Duration
	// UserAgentVersion is the agent version put in the User-Agent header.
	UserAgentVersion string
}

// Client calls the Portal Agent API.
type Client struct {
	base      *url.URL
	http      *http.Client
	userAgent string
}

// ValidateURL parses a portal base URL and enforces the transport rule:
// HTTPS always, with plain HTTP accepted only for a loopback host so the agent
// can be exercised against a portal on the same development machine.
func ValidateURL(raw string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return nil, fmt.Errorf("portal: invalid portal URL: %w", err)
	}
	if u.Host == "" || u.Hostname() == "" {
		return nil, errors.New("portal: the portal URL needs a host, for example https://portal.example.com")
	}
	if u.User != nil {
		return nil, errors.New("portal: the portal URL must not contain credentials")
	}
	if u.RawQuery != "" || u.Fragment != "" {
		return nil, errors.New("portal: the portal URL must not contain a query string or fragment")
	}
	switch u.Scheme {
	case "https":
	case "http":
		if !isLoopback(u.Hostname()) {
			return nil, ErrInsecureURL
		}
	default:
		return nil, ErrInsecureURL
	}
	u.Path = strings.TrimRight(u.Path, "/")
	return u, nil
}

func isLoopback(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// New builds a Client for a portal base URL.
func New(baseURL string, opts Options) (*Client, error) {
	u, err := ValidateURL(baseURL)
	if err != nil {
		return nil, err
	}
	tlsConfig := &tls.Config{MinVersion: tls.VersionTLS12}
	if opts.CACertFile != "" {
		pem, err := os.ReadFile(opts.CACertFile)
		if err != nil {
			return nil, fmt.Errorf("portal: reading CA certificate file: %w", err)
		}
		pool, err := x509.SystemCertPool()
		if err != nil || pool == nil {
			pool = x509.NewCertPool()
		}
		if !pool.AppendCertsFromPEM(pem) {
			return nil, errors.New("portal: the CA certificate file contains no PEM certificate")
		}
		tlsConfig.RootCAs = pool
	}
	timeout := opts.Timeout
	if timeout <= 0 {
		timeout = defaultTimeout
	}
	transport := &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		TLSClientConfig:       tlsConfig,
		TLSHandshakeTimeout:   15 * time.Second,
		ResponseHeaderTimeout: timeout,
		MaxIdleConns:          1,
		IdleConnTimeout:       30 * time.Second,
		ForceAttemptHTTP2:     true,
	}
	return &Client{
		base: u,
		http: &http.Client{
			Transport: transport,
			Timeout:   timeout,
			// A redirect could carry the device secret to another host, so
			// none is followed; a 3xx is reported as an error.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		userAgent: fmt.Sprintf("m365-assess-agent/%s (%s/%s)", opts.UserAgentVersion, runtime.GOOS, runtime.GOARCH),
	}, nil
}

// BaseURL returns the validated portal base URL.
func (c *Client) BaseURL() string { return c.base.String() }

func (c *Client) post(ctx context.Context, path, token string, body, out any, wantStatus int) error {
	payload, err := json.Marshal(body)
	if err != nil {
		return fmt.Errorf("portal: encoding request: %w", err)
	}
	return c.do(ctx, http.MethodPost, path, token, payload, out, wantStatus)
}

// do sends one request to the portal and decodes a JSON reply into out. A nil
// payload sends no body.
func (c *Client) do(ctx context.Context, method, path, token string, payload []byte, out any, wantStatus int) error {
	endpoint := *c.base
	endpoint.Path += path
	var body io.Reader
	if payload != nil {
		body = bytes.NewReader(payload)
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint.String(), body)
	if err != nil {
		return fmt.Errorf("portal: building request: %w", err)
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", c.userAgent)
	if token != "" {
		req.Header.Set(TokenHeader, token)
	}

	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("portal: %s: %w", path, redactURLError(err))
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if err != nil {
		return fmt.Errorf("portal: reading response from %s: %w", path, err)
	}
	if resp.StatusCode != wantStatus {
		apiErr := &APIError{Status: resp.StatusCode}
		var envelope struct {
			Code          string `json:"code"`
			Message       string `json:"message"`
			CorrelationID string `json:"correlationId"`
		}
		if json.Unmarshal(data, &envelope) == nil {
			apiErr.Code, apiErr.Message, apiErr.CorrelationID = envelope.Code, envelope.Message, envelope.CorrelationID
		}
		return apiErr
	}
	if err := json.Unmarshal(data, out); err != nil {
		return fmt.Errorf("portal: %s returned a response that is not the expected JSON: %w", path, err)
	}
	return nil
}

// redactURLError strips the URL from a transport error. The URL carries no
// secret, but keeping errors free of request detail is the safer habit.
func redactURLError(err error) error {
	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		return urlErr.Err
	}
	return err
}

// Enrol exchanges an enrolment token for a per-device credential.
func (c *Client) Enrol(ctx context.Context, req EnrolRequest) (EnrolResponse, error) {
	var resp EnrolResponse
	if err := c.post(ctx, EnrolPath, "", req, &resp, http.StatusCreated); err != nil {
		return EnrolResponse{}, err
	}
	if resp.AgentID == "" || resp.AgentSecret == "" {
		return EnrolResponse{}, errors.New("portal: the enrolment response has no agentId or agentSecret")
	}
	return resp, nil
}

// Checkin posts facts for an enrolled agent.
func (c *Client) Checkin(ctx context.Context, agentSecret string, req CheckinRequest) (CheckinResponse, error) {
	if agentSecret == "" {
		return CheckinResponse{}, errors.New("portal: no agent secret; enrol first")
	}
	var resp CheckinResponse
	if err := c.post(ctx, CheckinPath, agentSecret, req, &resp, http.StatusOK); err != nil {
		return CheckinResponse{}, err
	}
	return resp, nil
}

// UploadEvidence posts one posture extract to the tenant's Evidence Locker.
// The request carries the SHA-256 the agent computed; the portal rejects a
// body that does not hash to it, and the digest the portal says it stored is
// checked against it again here.
func (c *Client) UploadEvidence(ctx context.Context, agentSecret string, req EvidenceRequest) (EvidenceResponse, error) {
	if agentSecret == "" {
		return EvidenceResponse{}, errors.New("portal: no agent secret; enrol first")
	}
	var resp EvidenceResponse
	if err := c.post(ctx, EvidencePath, agentSecret, req, &resp, http.StatusCreated); err != nil {
		return EvidenceResponse{}, err
	}
	if resp.ArtifactID == "" {
		return EvidenceResponse{}, errors.New("portal: the evidence response has no artifactId")
	}
	if !strings.EqualFold(resp.Sha256, req.ExpectedSha256) {
		return EvidenceResponse{}, errors.New("portal: the portal stored an artifact with a different SHA-256 than the agent sent")
	}
	return resp, nil
}

// Releases fetches the agent release manifest as the portal sent it. The
// manifest is untrusted until internal/release has verified a signature in
// it; nothing in it is acted on here.
func (c *Client) Releases(ctx context.Context, agentSecret string) ([]byte, error) {
	if agentSecret == "" {
		return nil, errors.New("portal: no agent secret; enrol first")
	}
	var manifest json.RawMessage
	if err := c.do(ctx, http.MethodGet, ReleasesPath, agentSecret, nil, &manifest, http.StatusOK); err != nil {
		return nil, err
	}
	return manifest, nil
}
