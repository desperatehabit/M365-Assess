// Package release verifies an agent release manifest. It reads and checks; it
// never downloads, installs or runs anything.
//
// A manifest is what the portal's GET /v1/agent-releases returns. The portal
// stores each artifact's signature as an opaque string and does not check it,
// so the manifest is untrusted input: the only thing that makes a release
// acceptable is an Ed25519 signature from a key compiled into this binary
// (version.ReleaseSigningKeys). A compromised portal can therefore withhold a
// release or replay an old one, but cannot make the agent accept a binary the
// release key did not sign.
package release

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"regexp"
	"strings"

	"github.com/desperatehabit/M365-Assess/agent/internal/version"
)

// Release channels, as the portal names them.
const (
	ChannelPilot = "pilot"
	ChannelAll   = "all"
)

// Verification failures. Each means the release must not be used.
var (
	// ErrNoKeys means this build carries no release signing key.
	ErrNoKeys = errors.New("release: this build carries no release signing key, so no release can be verified")
	// ErrNoArtifact means the release has no binary for this platform.
	ErrNoArtifact = errors.New("release: the release has no artifact for this platform")
	// ErrBadSignature means no trusted key produced the signature.
	ErrBadSignature = errors.New("release: the signature was not made by a trusted release key")
	// ErrDigestMismatch means a file is not the binary the release names.
	ErrDigestMismatch = errors.New("release: the file's SHA-256 digest does not match the release")
)

// Artifact is one platform's binary in a release.
type Artifact struct {
	URL       string `json:"url"`
	SHA256    string `json:"sha256"`
	Signature string `json:"signature"`
}

// Channel is the release published on one channel.
type Channel struct {
	Channel             string              `json:"channel"`
	Version             string              `json:"version"`
	Artifacts           map[string]Artifact `json:"artifacts"`
	MinSupportedVersion string              `json:"minSupportedVersion"`
	ReleaseNotes        string              `json:"releaseNotes"`
	PublishedAt         string              `json:"publishedAt"`
}

// Parse reads a release manifest: either the whole GET /v1/agent-releases
// response ({"channels": [...]}) or a single channel record.
func Parse(data []byte) ([]Channel, error) {
	var envelope struct {
		Channels *[]Channel `json:"channels"`
	}
	if err := json.Unmarshal(data, &envelope); err != nil {
		return nil, fmt.Errorf("release: the manifest is not valid JSON: %w", err)
	}
	if envelope.Channels != nil {
		return *envelope.Channels, nil
	}
	var single Channel
	if err := json.Unmarshal(data, &single); err != nil {
		return nil, fmt.Errorf("release: the manifest is not valid JSON: %w", err)
	}
	if single.Channel == "" || single.Version == "" {
		return nil, errors.New("release: the manifest has neither a channels list nor a channel record")
	}
	return []Channel{single}, nil
}

// Find returns the release on a channel.
func Find(channels []Channel, name string) (Channel, bool) {
	for _, c := range channels {
		if c.Channel == name {
			return c, true
		}
	}
	return Channel{}, false
}

// Verified is a release whose artifact for one platform passed every check.
type Verified struct {
	Channel             string `json:"channel"`
	Version             string `json:"version"`
	Platform            string `json:"platform"`
	URL                 string `json:"url"`
	SHA256              string `json:"sha256"`
	MinSupportedVersion string `json:"minSupportedVersion,omitempty"`
}

var reSHA256 = regexp.MustCompile(`^[0-9a-f]{64}$`)

// Statement is the exact byte string a release key signs for one artifact.
// It binds the version, the platform and the binary's digest together, so a
// signature cannot be moved to another version or another binary, and the
// signature can be checked without downloading the binary.
func Statement(releaseVersion, platform, sha256Hex string) []byte {
	return []byte("m365-assess-agent release v1\nversion=" + releaseVersion + "\nplatform=" + platform + "\nsha256=" + sha256Hex + "\n")
}

// TrustedKeys decodes a list of base64 Ed25519 public keys separated by
// commas or white space. An empty list is not an error here; Verify refuses
// to verify with no key.
func TrustedKeys(list string) ([]ed25519.PublicKey, error) {
	var keys []ed25519.PublicKey
	for _, field := range strings.FieldsFunc(list, func(r rune) bool { return r == ',' || r == ' ' || r == '\t' || r == '\n' || r == '\r' }) {
		raw, err := base64.StdEncoding.DecodeString(field)
		if err != nil || len(raw) != ed25519.PublicKeySize {
			return nil, fmt.Errorf("release: a release signing key is not a base64 %d-byte Ed25519 public key", ed25519.PublicKeySize)
		}
		keys = append(keys, ed25519.PublicKey(raw))
	}
	return keys, nil
}

func decodeSignature(text string) ([]byte, error) {
	text = strings.TrimSpace(text)
	for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding} {
		if raw, err := enc.DecodeString(text); err == nil && len(raw) == ed25519.SignatureSize {
			return raw, nil
		}
	}
	return nil, fmt.Errorf("release: the signature is not a base64 %d-byte Ed25519 signature", ed25519.SignatureSize)
}

// Verify checks one platform's artifact in a release: a well-formed version,
// an https URL, a 64-character hex digest, and a signature over Statement by
// one of the trusted keys. Every check must pass.
func Verify(c Channel, platform string, keys []ed25519.PublicKey) (Verified, error) {
	if !version.Valid(c.Version) {
		return Verified{}, fmt.Errorf("release: the release version %q is not MAJOR.MINOR.PATCH", c.Version)
	}
	if c.MinSupportedVersion != "" && !version.Valid(c.MinSupportedVersion) {
		return Verified{}, fmt.Errorf("release: the minimum supported version %q is not MAJOR.MINOR.PATCH", c.MinSupportedVersion)
	}
	artifact, ok := c.Artifacts[platform]
	if !ok {
		return Verified{}, fmt.Errorf("%w (%s)", ErrNoArtifact, platform)
	}
	u, err := url.Parse(artifact.URL)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil {
		return Verified{}, errors.New("release: the artifact URL must be an https URL with a host and no credentials")
	}
	digest := strings.ToLower(strings.TrimSpace(artifact.SHA256))
	if !reSHA256.MatchString(digest) {
		return Verified{}, errors.New("release: the artifact digest is not a 64-character hex SHA-256")
	}
	signature, err := decodeSignature(artifact.Signature)
	if err != nil {
		return Verified{}, err
	}
	if len(keys) == 0 {
		return Verified{}, ErrNoKeys
	}
	statement := Statement(c.Version, platform, digest)
	for _, key := range keys {
		if len(key) == ed25519.PublicKeySize && ed25519.Verify(key, statement, signature) {
			return Verified{
				Channel: c.Channel, Version: c.Version, Platform: platform,
				URL: u.String(), SHA256: digest, MinSupportedVersion: c.MinSupportedVersion,
			}, nil
		}
	}
	return Verified{}, ErrBadSignature
}

// Standing of the running agent against a verified release.
const (
	UpToDate        = "up-to-date"
	UpdateAvailable = "update-available"
	// UpdateRequired: the running agent is older than the release's minimum
	// supported version.
	UpdateRequired = "update-required"
	// Ahead: the running agent is newer than the release on this channel.
	Ahead = "ahead"
)

// Standing compares the running agent's version with a verified release.
func Standing(current string, v Verified) (string, error) {
	order, err := version.Compare(current, v.Version)
	if err != nil {
		return "", err
	}
	switch {
	case order == 0:
		return UpToDate, nil
	case order > 0:
		return Ahead, nil
	}
	if v.MinSupportedVersion != "" {
		below, err := version.Compare(current, v.MinSupportedVersion)
		if err != nil {
			return "", err
		}
		if below < 0 {
			return UpdateRequired, nil
		}
	}
	return UpdateAvailable, nil
}

// VerifyFile checks that the file at path is the binary a verified release
// names, by SHA-256. The file is read, never executed.
func VerifyFile(path string, v Verified) error {
	f, err := os.Open(path)
	if err != nil {
		return fmt.Errorf("release: opening the file to verify: %w", err)
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return fmt.Errorf("release: reading the file to verify: %w", err)
	}
	if got := hex.EncodeToString(h.Sum(nil)); got != v.SHA256 {
		return fmt.Errorf("%w: the file is %s, the release is %s", ErrDigestMismatch, got, v.SHA256)
	}
	return nil
}
