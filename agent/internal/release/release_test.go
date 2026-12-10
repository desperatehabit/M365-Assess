package release

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// All keys, digests and URLs here are invented for the tests.

// testKey returns a deterministic key pair; seed picks which one.
func testKey(seed byte) (ed25519.PublicKey, ed25519.PrivateKey) {
	private := ed25519.NewKeyFromSeed([]byte(strings.Repeat(string(rune(seed)), ed25519.SeedSize)))
	return private.Public().(ed25519.PublicKey), private
}

const testDigest = "3b1f5c2a9d8e7f60112233445566778899aabbccddeeff00112233445566aabb"

func sign(private ed25519.PrivateKey, releaseVersion, platform, digest string) string {
	return base64.StdEncoding.EncodeToString(ed25519.Sign(private, Statement(releaseVersion, platform, digest)))
}

// signedChannel is a release for linux and windows signed by private.
func signedChannel(private ed25519.PrivateKey, releaseVersion string) Channel {
	return Channel{
		Channel: ChannelAll, Version: releaseVersion,
		Artifacts: map[string]Artifact{
			"linux":   {URL: "https://downloads.example.com/agent/m365-assess-agent", SHA256: testDigest, Signature: sign(private, releaseVersion, "linux", testDigest)},
			"windows": {URL: "https://downloads.example.com/agent/m365-assess-agent.exe", SHA256: testDigest, Signature: sign(private, releaseVersion, "windows", testDigest)},
		},
	}
}

func TestVerifyAcceptsASignedRelease(t *testing.T) {
	public, private := testKey('a')
	other, _ := testKey('b')
	c := signedChannel(private, "0.3.0")
	c.MinSupportedVersion = "0.2.0"

	// The second of two trusted keys is enough: that is how a key is rotated.
	v, err := Verify(c, "linux", []ed25519.PublicKey{other, public})
	if err != nil {
		t.Fatal(err)
	}
	want := Verified{
		Channel: "all", Version: "0.3.0", Platform: "linux",
		URL: "https://downloads.example.com/agent/m365-assess-agent", SHA256: testDigest, MinSupportedVersion: "0.2.0",
	}
	if v != want {
		t.Errorf("verified = %+v\nwant %+v", v, want)
	}
}

func TestVerifyRejects(t *testing.T) {
	public, private := testKey('a')
	other, otherPrivate := testKey('b')
	keys := []ed25519.PublicKey{public}
	cases := []struct {
		name     string
		mutate   func(c *Channel)
		platform string
		keys     []ed25519.PublicKey
		wantErr  error
		wantText string
	}{
		{"no trusted key in this build", func(*Channel) {}, "linux", nil, ErrNoKeys, ""},
		{"signed by a key that is not trusted", func(c *Channel) { *c = signedChannel(otherPrivate, "0.3.0") }, "linux", keys, ErrBadSignature, ""},
		{"trusting only another key", func(*Channel) {}, "linux", []ed25519.PublicKey{other}, ErrBadSignature, ""},
		{"digest swapped after signing", func(c *Channel) {
			a := c.Artifacts["linux"]
			a.SHA256 = strings.Repeat("0", 64)
			c.Artifacts["linux"] = a
		}, "linux", keys, ErrBadSignature, ""},
		{"version relabelled after signing", func(c *Channel) { c.Version = "9.9.9" }, "linux", keys, ErrBadSignature, ""},
		{"a windows signature offered for linux", func(c *Channel) {
			a := c.Artifacts["linux"]
			a.Signature = c.Artifacts["windows"].Signature
			c.Artifacts["linux"] = a
		}, "linux", keys, ErrBadSignature, ""},
		{"no artifact for the platform", func(c *Channel) { delete(c.Artifacts, "linux") }, "linux", keys, ErrNoArtifact, ""},
		{"an unknown platform", func(*Channel) {}, "darwin", keys, ErrNoArtifact, ""},
		{"plain http", func(c *Channel) {
			a := c.Artifacts["linux"]
			a.URL = "http://downloads.example.com/agent/m365-assess-agent"
			c.Artifacts["linux"] = a
		}, "linux", keys, nil, "https URL"},
		{"credentials in the URL", func(c *Channel) {
			a := c.Artifacts["linux"]
			a.URL = "https://user:pass@downloads.example.com/agent"
			c.Artifacts["linux"] = a
		}, "linux", keys, nil, "https URL"},
		{"a URL with no host", func(c *Channel) {
			a := c.Artifacts["linux"]
			a.URL = "https:///agent"
			c.Artifacts["linux"] = a
		}, "linux", keys, nil, "https URL"},
		{"a file URL", func(c *Channel) {
			a := c.Artifacts["linux"]
			a.URL = "file:///usr/local/bin/m365-assess-agent"
			c.Artifacts["linux"] = a
		}, "linux", keys, nil, "https URL"},
		{"a short digest", func(c *Channel) {
			a := c.Artifacts["linux"]
			a.SHA256 = "abc123"
			c.Artifacts["linux"] = a
		}, "linux", keys, nil, "64-character hex"},
		{"a digest that is not hex", func(c *Channel) {
			a := c.Artifacts["linux"]
			a.SHA256 = strings.Repeat("z", 64)
			c.Artifacts["linux"] = a
		}, "linux", keys, nil, "64-character hex"},
		{"an empty signature", func(c *Channel) {
			a := c.Artifacts["linux"]
			a.Signature = ""
			c.Artifacts["linux"] = a
		}, "linux", keys, nil, "Ed25519 signature"},
		{"a signature of the wrong length", func(c *Channel) {
			a := c.Artifacts["linux"]
			a.Signature = base64.StdEncoding.EncodeToString([]byte("not a signature"))
			c.Artifacts["linux"] = a
		}, "linux", keys, nil, "Ed25519 signature"},
		{"a signature that is not base64", func(c *Channel) {
			a := c.Artifacts["linux"]
			a.Signature = "-----BEGIN PGP SIGNATURE-----"
			c.Artifacts["linux"] = a
		}, "linux", keys, nil, "Ed25519 signature"},
		{"a version that is not a version", func(c *Channel) { c.Version = "latest" }, "linux", keys, nil, "not MAJOR.MINOR.PATCH"},
		{"a version carrying a line break", func(c *Channel) { c.Version = "0.3.0\nplatform=windows" }, "linux", keys, nil, "not MAJOR.MINOR.PATCH"},
		{"a malformed minimum version", func(c *Channel) { c.MinSupportedVersion = "soon" }, "linux", keys, nil, "minimum supported version"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := signedChannel(private, "0.3.0")
			tc.mutate(&c)
			v, err := Verify(c, tc.platform, tc.keys)
			if err == nil {
				t.Fatalf("Verify accepted the release: %+v", v)
			}
			if v != (Verified{}) {
				t.Errorf("a rejected release still returned %+v", v)
			}
			if tc.wantErr != nil && !errors.Is(err, tc.wantErr) {
				t.Errorf("error = %v, want %v", err, tc.wantErr)
			}
			if tc.wantText != "" && !strings.Contains(err.Error(), tc.wantText) {
				t.Errorf("error %q does not mention %q", err, tc.wantText)
			}
		})
	}
}

func TestVerifyNormalisesTheDigestAndSignatureEncoding(t *testing.T) {
	public, private := testKey('a')
	c := signedChannel(private, "0.3.0")
	a := c.Artifacts["linux"]
	a.SHA256 = " " + strings.ToUpper(testDigest) + " "
	a.Signature = strings.TrimRight(a.Signature, "=") + "\n"
	c.Artifacts["linux"] = a
	v, err := Verify(c, "linux", []ed25519.PublicKey{public})
	if err != nil {
		t.Fatal(err)
	}
	if v.SHA256 != testDigest {
		t.Errorf("digest = %q, want lower case", v.SHA256)
	}
}

func TestStatementIsStable(t *testing.T) {
	// The release pipeline signs exactly these bytes. Changing them
	// invalidates every signature already issued.
	const want = "m365-assess-agent release v1\nversion=0.3.0\nplatform=linux\nsha256=" + testDigest + "\n"
	if got := string(Statement("0.3.0", "linux", testDigest)); got != want {
		t.Errorf("statement = %q\nwant %q", got, want)
	}
}

func TestParse(t *testing.T) {
	const full = `{"channels":[
		{"channel":"pilot","version":"0.4.0-rc.1","artifacts":{"linux":{"url":"https://downloads.example.com/a","sha256":"aa","signature":"bb"}},"minSupportedVersion":null,"releaseNotes":"","promotedFrom":null,"publishedBy":"operator","publishedAt":"2026-12-09T20:00:00.000Z","updatedAt":"2026-12-09T20:00:00.000Z"},
		{"channel":"all","version":"0.3.0","artifacts":{},"minSupportedVersion":"0.2.0","releaseNotes":"notes","promotedFrom":"pilot","publishedBy":"operator","publishedAt":"2026-12-08T20:00:00.000Z","updatedAt":"2026-12-08T20:00:00.000Z"}
	],"history":[{"id":"h1","channel":"all","version":"0.3.0","action":"promoted","actor":"operator","at":"2026-12-08T20:00:00.000Z","notes":""}]}`
	channels, err := Parse([]byte(full))
	if err != nil {
		t.Fatal(err)
	}
	if len(channels) != 2 {
		t.Fatalf("got %d channels", len(channels))
	}
	pilot, ok := Find(channels, ChannelPilot)
	if !ok || pilot.Version != "0.4.0-rc.1" || pilot.MinSupportedVersion != "" || pilot.Artifacts["linux"].URL != "https://downloads.example.com/a" {
		t.Errorf("pilot = %+v", pilot)
	}
	all, ok := Find(channels, ChannelAll)
	if !ok || all.MinSupportedVersion != "0.2.0" || all.ReleaseNotes != "notes" {
		t.Errorf("all = %+v", all)
	}
	if _, ok := Find(channels, "beta"); ok {
		t.Error("found a channel that does not exist")
	}

	single, err := Parse([]byte(`{"channel":"all","version":"0.3.0","artifacts":{}}`))
	if err != nil || len(single) != 1 || single[0].Version != "0.3.0" {
		t.Errorf("single record: %+v, %v", single, err)
	}
	empty, err := Parse([]byte(`{"channels":[],"history":[]}`))
	if err != nil || len(empty) != 0 {
		t.Errorf("a portal with no releases: %+v, %v", empty, err)
	}
	for _, bad := range []string{``, `not json`, `[]`, `{}`, `{"version":"0.3.0"}`, `{"channels":"all"}`} {
		if got, err := Parse([]byte(bad)); err == nil {
			t.Errorf("Parse(%q) = %+v, want an error", bad, got)
		}
	}
}

func TestTrustedKeys(t *testing.T) {
	a, _ := testKey('a')
	b, _ := testKey('b')
	encA, encB := base64.StdEncoding.EncodeToString(a), base64.StdEncoding.EncodeToString(b)

	keys, err := TrustedKeys(encA + ", " + encB + "\n")
	if err != nil || len(keys) != 2 || !keys[0].Equal(a) || !keys[1].Equal(b) {
		t.Errorf("keys = %v, %v", keys, err)
	}
	if keys, err := TrustedKeys(""); err != nil || len(keys) != 0 {
		t.Errorf("an empty list: %v, %v", keys, err)
	}
	for _, bad := range []string{"not-base64!", base64.StdEncoding.EncodeToString([]byte("too short")), encA + "," + "AAAA"} {
		if keys, err := TrustedKeys(bad); err == nil {
			t.Errorf("TrustedKeys(%q) = %v, want an error", bad, keys)
		}
	}
}

func TestStanding(t *testing.T) {
	cases := []struct {
		current, release, minimum, want string
	}{
		{"0.2.0", "0.2.0", "", UpToDate},
		{"0.2.0", "0.3.0", "", UpdateAvailable},
		{"0.2.0", "0.3.0", "0.2.0", UpdateAvailable},
		{"0.2.0", "0.3.0", "0.1.0", UpdateAvailable},
		{"0.2.0", "0.3.0", "0.2.1", UpdateRequired},
		{"0.2.0", "0.3.0", "0.3.0", UpdateRequired},
		{"0.3.0", "0.2.0", "", Ahead},
		// A replayed old release never asks for a downgrade.
		{"0.3.0", "0.2.0", "0.9.0", Ahead},
		{"0.3.0-rc.1", "0.3.0", "", UpdateAvailable},
		{"0.3.0", "0.3.0-rc.1", "", Ahead},
	}
	for _, tc := range cases {
		got, err := Standing(tc.current, Verified{Version: tc.release, MinSupportedVersion: tc.minimum})
		if err != nil || got != tc.want {
			t.Errorf("Standing(%s against %s, minimum %q) = %q, %v; want %q", tc.current, tc.release, tc.minimum, got, err, tc.want)
		}
	}
	if _, err := Standing("dev", Verified{Version: "0.3.0"}); err == nil {
		t.Error("Standing accepted a current version that is not a version")
	}
}

func TestVerifyFile(t *testing.T) {
	content := []byte("an invented binary\n")
	sum := sha256.Sum256(content)
	path := filepath.Join(t.TempDir(), "m365-assess-agent.new")
	if err := os.WriteFile(path, content, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := VerifyFile(path, Verified{SHA256: hex.EncodeToString(sum[:])}); err != nil {
		t.Errorf("a matching file was refused: %v", err)
	}
	if err := VerifyFile(path, Verified{SHA256: testDigest}); !errors.Is(err, ErrDigestMismatch) {
		t.Errorf("error = %v, want ErrDigestMismatch", err)
	}
	if err := VerifyFile(filepath.Join(t.TempDir(), "absent"), Verified{SHA256: testDigest}); err == nil || errors.Is(err, ErrDigestMismatch) {
		t.Errorf("a missing file: %v", err)
	}
}
