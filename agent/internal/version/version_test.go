package version

import "testing"

func TestCompare(t *testing.T) {
	// Each row is older than the next.
	ordered := []string{
		"0.1.0", "0.1.1", "0.2.0-alpha", "0.2.0-alpha.1", "0.2.0-alpha.beta", "0.2.0-beta", "0.2.0-beta.2",
		"0.2.0-beta.11", "0.2.0-rc.1", "0.2.0", "0.10.0", "1.0.0", "1.0.1", "2.0.0",
	}
	for i := range ordered {
		for j := range ordered {
			got, err := Compare(ordered[i], ordered[j])
			if err != nil {
				t.Fatalf("Compare(%s, %s): %v", ordered[i], ordered[j], err)
			}
			if want := sign(i - j); got != want {
				t.Errorf("Compare(%s, %s) = %d, want %d", ordered[i], ordered[j], got, want)
			}
		}
	}
	if got, err := Compare("v1.2.3", "1.2.3"); err != nil || got != 0 {
		t.Errorf("a leading v should be ignored: %d, %v", got, err)
	}
}

func TestCompareRejectsWhatIsNotAVersion(t *testing.T) {
	for _, bad := range []string{
		"", "1", "1.2", "1.2.3.4", "01.2.3", "1.2.3+build5", "1.2.x", "latest", "1.2.3-", "1.2.3-a..b",
		"1.2.3\n", " 1.2.3", "1.2.3 ", "1.2.3-rc 1", "99999999999999999999.0.0",
	} {
		if Valid(bad) {
			t.Errorf("Valid(%q) = true", bad)
		}
		if _, err := Compare(bad, "1.0.0"); err == nil {
			t.Errorf("Compare(%q, 1.0.0) succeeded", bad)
		}
		if _, err := Compare("1.0.0", bad); err == nil {
			t.Errorf("Compare(1.0.0, %q) succeeded", bad)
		}
	}
}

func TestThisBuildsVersionsAreValid(t *testing.T) {
	if !Valid(Agent) || !Valid(CheckSet) {
		t.Errorf("Agent %q or CheckSet %q is not a valid version", Agent, CheckSet)
	}
}
