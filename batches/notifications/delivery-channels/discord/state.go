package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
)

func withDeliveryFile(directory, slot string, handle func(string) error) error {
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return err
	}
	lock, err := os.OpenFile(filepath.Join(directory, ".lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return err
	}
	defer lock.Close()
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		return fmt.Errorf("lock Discord delivery state: %w", err)
	}
	return handle(filepath.Join(directory, slot+".json"))
}

func loadDelivery(path string) ([]deliveryPart, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var parts []deliveryPart
	if err := json.Unmarshal(raw, &parts); err != nil || parts == nil {
		return nil, errors.New("invalid Discord delivery state")
	}
	for _, part := range parts {
		confirmed := validMessageID(part.MessageID) && part.Payload == nil && !part.Unknown
		pending := part.MessageID == "" && part.Payload != nil
		if !confirmed && !pending {
			return nil, errors.New("invalid Discord delivery part")
		}
	}
	return parts, nil
}

func saveDelivery(path string, parts []deliveryPart) error {
	directory := filepath.Dir(path)
	f, err := os.CreateTemp(directory, ".delivery-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err := json.NewEncoder(f).Encode(parts); err != nil {
		f.Close()
		return err
	}
	if err := errors.Join(f.Sync(), f.Close()); err != nil {
		return err
	}
	if err := os.Rename(f.Name(), path); err != nil {
		return err
	}
	dir, err := os.Open(directory)
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}
