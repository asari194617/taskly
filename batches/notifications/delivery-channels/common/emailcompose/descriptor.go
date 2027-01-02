package emailcompose

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/jhump/protoreflect/desc"
	"github.com/jhump/protoreflect/desc/protoparse"
)

const runtimeProtoDir = "/workspace/apps/email-compose/src/proto"

// Method loads a unary RPC from the same schema used by the composer server.
func Method(name string) (*desc.MethodDescriptor, error) {
	protoDir := runtimeProtoDir
	if _, err := os.Stat(protoDir); os.IsNotExist(err) {
		// Go tests and local batch runs can start from different module directories.
		dir, err := os.Getwd()
		if err != nil {
			return nil, err
		}
		for {
			candidate := filepath.Join(dir, "apps", "email-compose", "src", "proto")
			if _, err := os.Stat(filepath.Join(candidate, "email.proto")); err == nil {
				protoDir = candidate
				break
			}
			parent := filepath.Dir(dir)
			if parent == dir {
				break
			}
			dir = parent
		}
	}

	parser := protoparse.Parser{ImportPaths: []string{protoDir}}
	files, err := parser.ParseFiles("email.proto")
	if err != nil {
		return nil, fmt.Errorf("parse email composer proto: %w", err)
	}
	service := files[0].FindService("emailcompose.EmailComposer")
	if service != nil {
		if method := service.FindMethodByName(name); method != nil {
			return method, nil
		}
	}
	return nil, fmt.Errorf("emailcompose.EmailComposer/%s is missing from email.proto", name)
}
