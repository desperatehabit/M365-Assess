package app

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/desperatehabit/M365-Assess/agent/internal/probe/probetest"
	"github.com/desperatehabit/M365-Assess/agent/internal/release"
	"github.com/desperatehabit/M365-Assess/agent/internal/version"
)

// All keys, digests and URLs here are invented for the tests.

const releaseDigest = "3b1f5c2a9d8e7f60112233445566778899aabbccddeeff00112233445566aabb"

func releaseKey(seed string) (ed25519.PublicKey, ed25519.PrivateKey) {
	private := ed25519.NewKeyFromSeed([]byte(strings.Repeat(seed, ed25519.SeedSize)))
	return private.Public().(ed25519.PublicKey), private
}

// trust makes the harness trust one release key, as a release build would.
func (h *harness) trust(public ed25519.PublicKey) {
	h.ReleaseKeys = func() ([]ed25519.PublicKey, error) { return []ed25519.PublicKey{public}, nil }
}

// manifest builds a GET /v1/agent-releases response with one release on the
// "all" channel, its windows and linux artifacts signed by private.
func manifest(private ed25519.PrivateKey, releaseVersion, minSupported, digest string) string {
	artifact := func(platform string) release.Artifact {
		return release.Artifact{
			URL:       "https://downloads.example.com/agent/" + releaseVersion + "/" + platform,
			SHA256:    digest,
			Signature: base64.StdEncoding.EncodeToString(ed25519.Sign(private, release.Statement(releaseVersion, platform, digest))),
		}
	}
	doc := map[string]any{
		"channels": []release.Channel{{
			Channel: "all", Version: releaseVersion, MinSupportedVersion: minSupported,
			Artifacts: map[string]release.Artifact{"windows": artifact("windows"), "linux": artifact("linux")},
		}},
		"history": []any{},
	}
	data, _ := json.Marshal(doc)
	return string(data)
}

func writeFile(t *testing.T, name, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func updateReport(t *testing.T, h *harness) UpdateReport {
	t.Helper()
	var report UpdateReport
	if err := json.Unmarshal(h.stdout.Bytes(), &report); err != nil {
		t.Fatalf("output is not JSON: %v\n%s", err, h.stdout.String())
	}
	return report
}

func TestUpdateCheckStandings(t *testing.T) {
	public, private := releaseKey("a")
	cases := []struct {
		name, releaseVersion, minSupported, want, text string
	}{
		{"newer release", "9.0.0", "", release.UpdateAvailable, "Status: update available"},
		{"same release", version.Agent, "", release.UpToDate, "Status: up to date"},
		{"older release", "0.0.1", "", release.Ahead, "newer than the release on this channel"},
		{"below the minimum supported version", "9.0.0", "8.0.0", release.UpdateRequired, "update required"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newHarness(t, workstation())
			h.trust(public)
			path := writeFile(t, "releases.json", manifest(private, tc.releaseVersion, tc.minSupported, releaseDigest))

			if code := h.run("update", "--check", "--manifest", path, "--output", "json"); code != ExitOK {
				t.Fatalf("exit %d: %s", code, h.stderr.String())
			}
			report := updateReport(t, h)
			if report.Status != tc.want || !report.Verified || report.Release == nil || report.Source != path {
				t.Fatalf("report = %+v", report)
			}
			if report.AgentVersion != version.Agent || report.Platform != "windows" || report.Channel != "all" {
				t.Errorf("report header = %+v", report)
			}
			if got := report.Release; got.Version != tc.releaseVersion || got.SHA256 != releaseDigest || got.Platform != "windows" ||
				got.URL != "https://downloads.example.com/agent/"+tc.releaseVersion+"/windows" {
				t.Errorf("release = %+v", got)
			}

			if code := h.run("update", "--check", "--manifest", path); code != ExitOK {
				t.Fatalf("text: exit %d: %s", code, h.stderr.String())
			}
			out := h.stdout.String()
			for _, want := range []string{"signature verified", tc.text, releaseDigest, "https://downloads.example.com/agent/"} {
				if !strings.Contains(out, want) {
					t.Errorf("text output does not contain %q:\n%s", want, out)
				}
			}
			if h.clientsBuilt != 0 {
				t.Error("checking a manifest file built a portal client")
			}
			if _, err := os.Stat(h.dataDir); err == nil {
				t.Error("checking a manifest file created the data directory")
			}
		})
	}
}

func TestUpdateCheckUsesTheHostPlatform(t *testing.T) {
	public, private := releaseKey("a")
	h := newHarness(t, probetest.Linux())
	h.trust(public)
	path := writeFile(t, "releases.json", manifest(private, "9.0.0", "", releaseDigest))
	if code := h.run("update", "--check", "--manifest", path, "--output", "json"); code != ExitOK {
		t.Fatalf("exit %d: %s", code, h.stderr.String())
	}
	if report := updateReport(t, h); report.Platform != "linux" || !strings.HasSuffix(report.Release.URL, "/linux") {
		t.Errorf("report = %+v", report)
	}
}

func TestUpdateCheckRejects(t *testing.T) {
	public, private := releaseKey("a")
	_, stranger := releaseKey("b")
	good := manifest(private, "9.0.0", "", releaseDigest)
	cases := []struct {
		name     string
		manifest string
		trusted  bool
		reason   string
	}{
		{"a release signed by an unknown key", manifest(stranger, "9.0.0", "", releaseDigest), true, "not made by a trusted release key"},
		{"a digest changed after signing", strings.ReplaceAll(good, releaseDigest, strings.Repeat("0", 64)), true, "not made by a trusted release key"},
		{"a version changed after signing", strings.ReplaceAll(good, `"version":"9.0.0"`, `"version":"9.9.9"`), true, "not made by a trusted release key"},
		{"a download over plain http", strings.ReplaceAll(good, "https://downloads", "http://downloads"), true, "https URL"},
		{"a build with no release key", good, false, "no release signing key"},
		{"a manifest that is not JSON", "<html>sign in</html>", true, "not valid JSON"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newHarness(t, workstation())
			if tc.trusted {
				h.trust(public)
			}
			path := writeFile(t, "releases.json", tc.manifest)
			for _, format := range []string{"text", "json"} {
				if code := h.run("update", "--check", "--manifest", path, "--output", format); code != ExitUnverified {
					t.Fatalf("%s: exit %d, want %d: %s", format, code, ExitUnverified, h.stderr.String())
				}
				if !strings.Contains(h.stderr.String(), tc.reason) || !strings.Contains(h.stdout.String(), tc.reason) {
					t.Errorf("%s: reason %q missing\nstdout: %s\nstderr: %s", format, tc.reason, h.stdout.String(), h.stderr.String())
				}
				// An unverified release must never be offered as an update.
				for _, never := range []string{"update available", "update-available", "signature verified", "downloads.example.com"} {
					if strings.Contains(h.stdout.String(), never) {
						t.Errorf("%s: a rejected release still printed %q:\n%s", format, never, h.stdout.String())
					}
				}
			}
			h.run("update", "--check", "--manifest", path, "--output", "json")
			if report := updateReport(t, h); report.Verified || report.Status != "rejected" || report.Release != nil {
				t.Errorf("report = %+v", report)
			}
		})
	}
}

func TestUpdateCheckWithNoReleaseOnTheChannel(t *testing.T) {
	public, private := releaseKey("a")
	h := newHarness(t, workstation())
	h.trust(public)
	path := writeFile(t, "releases.json", manifest(private, "9.0.0", "", releaseDigest))
	if code := h.run("update", "--check", "--manifest", path, "--channel", "pilot"); code != ExitOK ||
		!strings.Contains(h.stdout.String(), "No release is published on channel pilot.") {
		t.Errorf("exit %d: %s%s", code, h.stdout.String(), h.stderr.String())
	}
	if code := h.run("update", "--check", "--manifest", path, "--channel", "pilot", "--output", "json"); code != ExitOK {
		t.Fatalf("exit %d", code)
	}
	if report := updateReport(t, h); report.Status != "no-release" || report.Verified {
		t.Errorf("report = %+v", report)
	}
}

func TestUpdateCheckVerifiesAFile(t *testing.T) {
	public, private := releaseKey("a")
	binary := "an invented agent binary\n"
	sum := sha256.Sum256([]byte(binary))
	h := newHarness(t, workstation())
	h.trust(public)
	path := writeFile(t, "releases.json", manifest(private, "9.0.0", "", hex.EncodeToString(sum[:])))

	match := writeFile(t, "m365-assess-agent.new", binary)
	if code := h.run("update", "--check", "--manifest", path, "--file", match); code != ExitOK || !strings.Contains(h.stdout.String(), "matches the release") {
		t.Errorf("matching file: exit %d: %s%s", code, h.stdout.String(), h.stderr.String())
	}
	h.run("update", "--check", "--manifest", path, "--file", match, "--output", "json")
	if report := updateReport(t, h); !report.FileVerified || report.File != match {
		t.Errorf("report = %+v", report)
	}

	other := writeFile(t, "m365-assess-agent.new", binary+"tampered")
	if code := h.run("update", "--check", "--manifest", path, "--file", other); code != ExitUnverified ||
		!strings.Contains(h.stdout.String(), "is not that release") || strings.Contains(h.stdout.String(), "matches the release") {
		t.Errorf("different file: exit %d: %s%s", code, h.stdout.String(), h.stderr.String())
	}
	h.run("update", "--check", "--manifest", path, "--file", other, "--output", "json")
	if report := updateReport(t, h); report.FileVerified || report.Status != "rejected" {
		t.Errorf("report = %+v", report)
	}

	if code := h.run("update", "--check", "--manifest", path, "--file", filepath.Join(t.TempDir(), "absent")); code != ExitError {
		t.Errorf("missing file: exit %d, want %d", code, ExitError)
	}
}

func TestUpdateCheckFromThePortal(t *testing.T) {
	public, private := releaseKey("a")
	p := newPortalStub(t)
	h := newHarness(t, workstation())
	h.trust(public)

	if code := h.run("update", "--check"); code != ExitNotEnrolled || !strings.Contains(h.stderr.String(), "--manifest") {
		t.Errorf("before enrolment: exit %d: %s", code, h.stderr.String())
	}
	h.enrol(t, p)

	// A portal that serves the manifest to operators only refuses the agent.
	// The agent says so and points at --manifest.
	if code := h.run("update", "--check"); code != ExitUnauthorized || !strings.Contains(h.stderr.String(), "signed-in operators only") ||
		!strings.Contains(h.stderr.String(), "--manifest") {
		t.Errorf("operator-only portal: exit %d: %s", code, h.stderr.String())
	}
	if strings.Contains(h.stdout.String()+h.stderr.String(), testSecret) {
		t.Error("the device secret was printed")
	}

	p.releases = manifest(private, "9.0.0", "", releaseDigest)
	if code := h.run("update", "--check", "--output", "json"); code != ExitOK {
		t.Fatalf("exit %d: %s", code, h.stderr.String())
	}
	if report := updateReport(t, h); report.Source != "portal" || report.Status != release.UpdateAvailable || !report.Verified {
		t.Errorf("report = %+v", report)
	}

	// What the portal sends is still untrusted: a release it altered is
	// rejected exactly as one in a file is.
	p.releases = strings.ReplaceAll(p.releases, releaseDigest, strings.Repeat("0", 64))
	if code := h.run("update", "--check"); code != ExitUnverified {
		t.Errorf("altered by the portal: exit %d: %s", code, h.stderr.String())
	}
}

func TestUpdateUsage(t *testing.T) {
	h := newHarness(t, workstation())
	path := writeFile(t, "releases.json", `{"channels":[]}`)
	for _, args := range [][]string{
		{"update"},
		{"update", "--manifest", path},
		{"update", "--check", "--channel", "beta", "--manifest", path},
		{"update", "--check", "--output", "yaml", "--manifest", path},
		{"update", "--check", "extra"},
		{"update", "--install"},
	} {
		if code := h.run(args...); code != ExitUsage {
			t.Errorf("%v: exit %d, want %d: %s", args, code, ExitUsage, h.stderr.String())
		}
	}
	if code := h.run("update"); code != ExitUsage || !strings.Contains(h.stderr.String(), "does not download or install updates") {
		t.Errorf("update without --check: %s", h.stderr.String())
	}
	if code := h.run("update", "--check", "--manifest", filepath.Join(t.TempDir(), "absent.json")); code != ExitError {
		t.Errorf("missing manifest: exit %d, want %d", code, ExitError)
	}
	big := writeFile(t, "big.json", strings.Repeat(" ", maxManifestBytes+1))
	if code := h.run("update", "--check", "--manifest", big); code != ExitError || !strings.Contains(h.stderr.String(), "larger than") {
		t.Errorf("oversized manifest: exit %d: %s", code, h.stderr.String())
	}
}

func TestCheckSetMismatchSaysWhichSideIsBehind(t *testing.T) {
	if got := describeMismatch("1.0.0"); !strings.Contains(got, "newer than the 1.0.0 the portal expects") || strings.Contains(got, "update the agent") {
		t.Errorf("agent ahead of the portal: %q", got)
	}
	if got := describeMismatch("9.0.0"); !strings.Contains(got, "update the agent") {
		t.Errorf("agent behind the portal: %q", got)
	}
	if got := describeMismatch("not-a-version"); !strings.Contains(got, "update the agent") {
		t.Errorf("unparseable portal version: %q", got)
	}
}
