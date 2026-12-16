package main

import (
	"crypto/rand"
	"errors"
	"os"
)

// Replicas share a configured key. A local checkout keeps its own key across
// restarts, separately from the database and outside version control.
func inviteKey() ([]byte, error) {
	if key := os.Getenv("INVITE_CODE_KEY"); key != "" {
		if len(key) < 32 {
			return nil, errors.New("INVITE_CODE_KEY must have at least 32 bytes")
		}
		return []byte(key), nil
	}
	const path = ".spacevoice-invite-key"
	key, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		key = make([]byte, 32)
		rand.Read(key)
		f, e := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if e != nil {
			return nil, e
		}
		_, err = f.Write(key)
		if e = f.Close(); err == nil {
			err = e
		}
	}
	if err != nil {
		return nil, err
	}
	if len(key) != 32 {
		return nil, errors.New("invalid local invite key")
	}
	return key, nil
}
