package api

import (
	"bytes"
	"image"
	"image/png"
	"testing"
)

func testLogo(t *testing.T, size int) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, size, size))); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestNormalizeLogo(t *testing.T) {
	if data, err := normalizeLogo(nil); err != nil || data != nil {
		t.Fatal("logo must be optional")
	}
	for _, bad := range [][]byte{[]byte("not png"), testLogo(t, 97), testLogo(t, 96)[:40]} {
		if _, err := normalizeLogo(bad); err == nil {
			t.Fatal("accepted invalid logo")
		}
	}
	src := testLogo(t, 96)
	got, err := normalizeLogo(append(src, 1, 2, 3))
	if err != nil || !bytes.Equal(got, src) {
		t.Fatalf("invalid thumbnail: %v", err)
	}
}
