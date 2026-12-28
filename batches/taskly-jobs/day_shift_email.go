package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"database/sql"
	"errors"
	"fmt"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/smtp"
	"net/textproto"
	"os"
	"strconv"
	"strings"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"
	"google.golang.org/protobuf/types/dynamicpb"
)

type composedEmail struct{ subject, text, html string }

func deliverDayShiftEmail(ctx context.Context, db *sql.DB, date string, recipients map[string][]dayShiftMember, members, events []string) error {
	conn, err := grpc.NewClient(env("EMAIL_COMPOSE_GRPC_ADDR", "email-compose:50051"), grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		return errors.New("could not initialize email-compose client")
	}
	defer conn.Close()

	failed := 0
	for _, locale := range []string{"ja", "en"} {
		if len(recipients[locale]) == 0 {
			continue
		}
		message, err := composeDayShift(ctx, conn, locale, members, events)
		if err != nil {
			failed += len(recipients[locale])
			fmt.Fprintln(os.Stderr, "Day shift email composition failed:", err)
			continue
		}
		for _, recipient := range recipients[locale] {
			if err := deliverDayShiftRecipient(ctx, db, date, recipient, message); err != nil {
				failed++
				fmt.Fprintln(os.Stderr, "Day shift email:", err)
			}
		}
	}
	if failed != 0 {
		return fmt.Errorf("day shift email delivery failed for %d recipient(s)", failed)
	}
	return nil
}

func composeDayShift(ctx context.Context, conn grpc.ClientConnInterface, locale string, members, events []string) (composedEmail, error) {
	// Match the canonical emailcompose contract in apps/email-compose/src/proto/email.proto.
	const method = "/emailcompose.EmailComposer/ComposeDayShift"
	desc, err := protodesc.NewFile(&descriptorpb.FileDescriptorProto{
		Name: proto.String("day_shift_email.proto"), Syntax: proto.String("proto3"), Package: proto.String("emailcompose"),
		MessageType: []*descriptorpb.DescriptorProto{
			emailDescriptor("ComposeDayShiftRequest", []string{"locale", "app_name", "members", "events"}, 2),
			emailDescriptor("ComposeResponse", []string{"subject", "html", "text"}, 3),
		},
	}, nil)
	if err != nil {
		return composedEmail{}, err
	}
	in := dynamicpb.NewMessage(desc.Messages().ByName("ComposeDayShiftRequest"))
	out := dynamicpb.NewMessage(desc.Messages().ByName("ComposeResponse"))
	fields := in.Descriptor().Fields()
	in.Set(fields.ByNumber(1), protoreflect.ValueOfString(locale))
	in.Set(fields.ByNumber(2), protoreflect.ValueOfString(env("APP_NAME", "Taskly")))
	for _, name := range members {
		in.Mutable(fields.ByNumber(3)).List().Append(protoreflect.ValueOfString(name))
	}
	for _, event := range events {
		in.Mutable(fields.ByNumber(4)).List().Append(protoreflect.ValueOfString(event))
	}

	attempts := min(envInt("EMAIL_COMPOSE_GRPC_MAX_ATTEMPTS", 3), 10)
	timeout := time.Duration(envInt("EMAIL_COMPOSE_GRPC_TIMEOUT", 10)) * time.Second
	seconds, parseErr := strconv.ParseFloat(env("EMAIL_COMPOSE_GRPC_RETRY_DELAY", "1"), 64)
	if parseErr != nil || !(seconds >= 0 && seconds <= 60) {
		seconds = 1
	}
	for attempt := 0; attempt < attempts; attempt++ {
		callCtx, cancel := context.WithTimeout(ctx, timeout)
		err = conn.Invoke(callCtx, method, in, out)
		cancel()
		if status.Code(err) != codes.Unavailable || attempt+1 == attempts {
			break
		}
		timer := time.NewTimer(time.Duration(seconds * float64(uint(1)<<attempt) * float64(time.Second)))
		select {
		case <-ctx.Done():
			timer.Stop()
			return composedEmail{}, ctx.Err()
		case <-timer.C:
		}
	}
	if err != nil {
		return composedEmail{}, fmt.Errorf("email-compose gRPC status %s", status.Code(err))
	}
	response := out.Descriptor().Fields()
	message := composedEmail{
		subject: out.Get(response.ByNumber(1)).String(),
		html:    out.Get(response.ByNumber(2)).String(),
		text:    out.Get(response.ByNumber(3)).String(),
	}
	if strings.TrimSpace(message.subject) == "" || strings.ContainsAny(message.subject, "\r\n") {
		return composedEmail{}, errors.New("email-compose returned an invalid subject")
	}
	return message, nil
}

func emailDescriptor(name string, fields []string, scalarCount int) *descriptorpb.DescriptorProto {
	desc := &descriptorpb.DescriptorProto{Name: proto.String(name)}
	for index, name := range fields {
		label := descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL
		if index >= scalarCount {
			label = descriptorpb.FieldDescriptorProto_LABEL_REPEATED
		}
		desc.Field = append(desc.Field, &descriptorpb.FieldDescriptorProto{
			Name: proto.String(name), Number: proto.Int32(int32(index + 1)),
			Type: descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum(), Label: label.Enum(),
		})
	}
	return desc
}

func deliverDayShiftRecipient(ctx context.Context, db *sql.DB, date string, recipient dayShiftMember, message composedEmail) error {
	key := fmt.Sprintf("dayshift:%s:email:%d", date, recipient.id)
	result, err := db.ExecContext(ctx, `INSERT INTO notification_deliveries
		(delivery_key, channel, user_id, status, attempts) VALUES (?, 'email', ?, 'sending', 1)
		ON DUPLICATE KEY UPDATE attempts=IF(status='error', attempts+1, attempts),
		error_message=IF(status='error', NULL, error_message), status=IF(status='error', 'sending', status)`, key, recipient.id)
	if err != nil {
		return errors.New("could not claim email delivery")
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if affected == 0 {
		var state string
		err := db.QueryRowContext(ctx, "SELECT status FROM notification_deliveries WHERE delivery_key = ?", key).Scan(&state)
		if err == nil && state == "sent" {
			return nil
		}
		return errors.New("email delivery is unresolved")
	}
	uncertain, sendErr := sendEmail(ctx, recipient.email, message)
	var recordedError any
	state := "sent"
	if sendErr != nil {
		if uncertain {
			// Keep the claim for manual reconciliation if the SMTP result is unknown.
			return sendErr
		}
		state, recordedError = "error", sendErr.Error()
	}
	_, err = db.ExecContext(ctx, `UPDATE notification_deliveries
		SET status = ?, error_message = ?, sent_at = IF(? = 'sent', NOW(), sent_at)
		WHERE delivery_key = ? AND status = 'sending'`, state, recordedError, state, key)
	if err != nil {
		return errors.New("could not record email delivery status")
	}
	return sendErr
}

func sendEmail(ctx context.Context, address string, message composedEmail) (bool, error) {
	host := env("SMTP_HOST", "localhost")
	from, err := mail.ParseAddress(env("SMTP_FROM", "noreply@taskly.local"))
	if err != nil {
		return false, errors.New("invalid SMTP sender")
	}
	to, err := mail.ParseAddress(address)
	if err != nil {
		return false, errors.New("invalid SMTP recipient")
	}
	data, err := emailData(from, to, message)
	if err != nil {
		return false, err
	}

	timeout := time.Duration(envInt("SMTP_TIMEOUT", 60)) * time.Second
	dialer := net.Dialer{Timeout: timeout}
	conn, err := dialer.DialContext(ctx, "tcp", net.JoinHostPort(host, env("SMTP_PORT", "25")))
	if err != nil {
		return false, errors.New("SMTP connection failed")
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	if err := conn.SetDeadline(time.Now().Add(timeout)); err != nil {
		return false, errors.New("could not set SMTP deadline")
	}
	client, err := smtp.NewClient(conn, host)
	if err != nil {
		return false, errors.New("SMTP session failed")
	}
	defer client.Close()
	if strings.EqualFold(strings.TrimSpace(os.Getenv("SMTP_TLS")), "starttls") {
		if err := client.StartTLS(&tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}); err != nil {
			return false, errors.New("SMTP STARTTLS failed")
		}
	}
	if pass := os.Getenv("SMTP_PASSWORD"); strings.TrimSpace(pass) != "" {
		if err := client.Auth(smtp.PlainAuth("", env("SMTP_USER", from.Address), pass, host)); err != nil {
			return false, errors.New("SMTP authentication failed")
		}
	}
	if err := client.Mail(from.Address); err != nil {
		return false, errors.New("SMTP sender rejected")
	}
	if err := client.Rcpt(to.Address); err != nil {
		return false, errors.New("SMTP recipient rejected")
	}
	writer, err := client.Data()
	if err != nil {
		return false, errors.New("SMTP DATA rejected")
	}
	if _, err := writer.Write(data); err != nil {
		return false, errors.New("SMTP message write failed before end of DATA")
	}
	if err := writer.Close(); err != nil {
		var reply *textproto.Error
		return !errors.As(err, &reply), errors.New("SMTP message acceptance failed")
	}
	return false, nil
}

func emailData(from, to *mail.Address, message composedEmail) ([]byte, error) {
	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	fmt.Fprintf(&buf, "From: %s\r\nTo: %s\r\nSubject: %s\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=%q\r\n\r\n",
		from, to, mime.QEncoding.Encode("utf-8", message.subject), writer.Boundary())
	parts := []struct{ kind, content string }{{"text/plain", message.text}}
	if message.html != "" {
		parts = append(parts, struct{ kind, content string }{"text/html", message.html})
	}
	for _, part := range parts {
		header := textproto.MIMEHeader{
			"Content-Type":              {part.kind + "; charset=utf-8"},
			"Content-Transfer-Encoding": {"quoted-printable"},
		}
		w, err := writer.CreatePart(header)
		if err != nil {
			return nil, err
		}
		encoded := quotedprintable.NewWriter(w)
		if _, err := encoded.Write([]byte(part.content)); err != nil {
			return nil, err
		}
		if err := encoded.Close(); err != nil {
			return nil, err
		}
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func envInt(key string, fallback int) int {
	n, err := strconv.Atoi(os.Getenv(key))
	if err != nil || n <= 0 || n > 86400 {
		return fallback
	}
	return n
}
