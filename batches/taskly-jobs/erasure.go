package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
)

const accountLimit = 100
const retentionDays = 30
const consentRetentionYears = 5

func eraseAccounts(ctx context.Context, db *sql.DB, now time.Time) error {
	auth, err := authEraser()
	if err != nil {
		return err
	}
	images, err := imageEraser()
	if err != nil {
		return err
	}
	cutoff := now.AddDate(0, 0, -retentionDays)
	count := 0
	for ; count < accountLimit; count++ {
		found, err := eraseNextAccount(ctx, db, cutoff, now.AddDate(-consentRetentionYears, 0, 0), auth, images)
		if err != nil {
			return err
		}
		if !found {
			break
		}
	}

	err = inTransaction(ctx, db, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM integration_jobs WHERE kind IN
			('task_discord', 'task_email', 'teams_inbound', 'teams_callback') AND created_at <= ?`, cutoff); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, "DELETE FROM notifications_queue WHERE created_at <= ?", cutoff)
		return err
	})
	if err == nil {
		fmt.Printf("erased %d accounts\n", count)
	}
	return err
}

type eraseExternal func(context.Context, int64) error

func eraseNextAccount(ctx context.Context, db *sql.DB, cutoff, consentCutoff time.Time, auth, images eraseExternal) (bool, error) {
	found := false
	err := inTransaction(ctx, db, func(tx *sql.Tx) error {
		var id int64
		var email string
		err := tx.QueryRowContext(ctx, `SELECT u.id, u.email FROM users u
			LEFT JOIN account_erasure_holds h ON h.user_id = u.id
			WHERE u.is_deleted = 1 AND u.deleted_at IS NOT NULL
			AND u.deleted_at <= ? AND h.user_id IS NULL
			AND (u.deleted_at <= ? OR NOT EXISTS (SELECT 1 FROM policy_consents p WHERE p.user_id = u.id))
			ORDER BY u.deleted_at, u.id LIMIT 1 FOR UPDATE`, cutoff, consentCutoff).Scan(&id, &email)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		found = true
		// External cleanup is repeatable if the application transaction rolls back.
		if err := auth(ctx, id); err != nil {
			return err
		}
		if err := images(ctx, id); err != nil {
			return err
		}
		return deleteAccountRows(ctx, tx, id, email)
	})
	if err != nil {
		// A database error can include row contents or identifying values.
		return false, errors.New("account erasure failed; transaction did not complete")
	}
	return found, nil
}

func deleteAccountRows(ctx context.Context, tx *sql.Tx, id int64, email string) error {
	if _, err := tx.ExecContext(ctx, `DELETE j FROM integration_jobs j
		LEFT JOIN tasks t ON t.id = CAST(JSON_UNQUOTE(JSON_EXTRACT(j.payload, '$.TaskID')) AS UNSIGNED)
		WHERE CAST(JSON_UNQUOTE(JSON_EXTRACT(j.payload, '$.Task.AddedUserID')) AS UNSIGNED) = ?
		OR CAST(JSON_UNQUOTE(JSON_EXTRACT(j.payload, '$.AddedUserID')) AS UNSIGNED) = ?
		OR t.added_user_id = ?`, id, id, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE q FROM notifications_queue q JOIN tasks t
		ON t.id = CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(q.event_key, ':', 4), ':', -1) AS UNSIGNED)
		WHERE q.event_key LIKE 'task:%' AND t.added_user_id = ?`, id); err != nil {
		return err
	}
	for _, table := range []string{"tasks_teams_logs", "flagged_contents", "user_reports", "tasks_users_completions"} {
		if _, err := tx.ExecContext(ctx, "DELETE child FROM "+table+" child JOIN tasks t ON t.id = child.task_id WHERE t.added_user_id = ?", id); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM tasks WHERE added_user_id = ?", id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM user_reports WHERE reporter_user_id = ?", id); err != nil {
		return err
	}
	for _, table := range []string{
		"api_action_logs", "api_keys", "blocks", "day_shift_assignment_users", "day_shift_cycle_group_members",
		"ical_keys", "logs", "mcps", "notification_deliveries", "notification_devices", "notification_type_prefs",
		"notifications_queue", "passkeys", "permissions", "policy_consents", "recovery_codes", "role_users", "sessions",
		"tasks_users_completions", "totp_secrets", "web_push_subscriptions",
	} {
		if _, err := tx.ExecContext(ctx, "DELETE FROM "+table+" WHERE user_id = ?", id); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM login_codes WHERE email = ?", email); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM email_suppressions WHERE email = ?", email); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, "DELETE FROM users WHERE id = ?", id)
	return err
}

func inTransaction(ctx context.Context, db *sql.DB, work func(*sql.Tx) error) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := work(tx); err != nil {
		return err
	}
	return tx.Commit()
}

func authEraser() (eraseExternal, error) {
	if os.Getenv("AUTH_ACCOUNT_LIFECYCLE_EXTERNAL") != "1" {
		return skipExternal, nil
	}
	base := strings.TrimRight(strings.TrimSpace(os.Getenv("AUTH_LIFECYCLE_SYNC_URL")), "/")
	token := os.Getenv("AUTH_INTERNAL_TOKEN")
	parsed, err := url.Parse(base)
	invalid := errors.New("auth lifecycle synchronization is not configured safely")
	if err != nil || parsed.Hostname() == "" || parsed.User != nil || parsed.Path != "" ||
		strings.ContainsAny(base, "?#") || token == "" ||
		(parsed.Scheme != "https" && parsed.Scheme != "http") {
		return nil, invalid
	}
	if strings.EqualFold(os.Getenv("NODE_ENV"), "production") {
		host := parsed.Hostname()
		private := host == "auth" || host == "localhost" || host == "127.0.0.1"
		if (parsed.Scheme != "https" && !private) || len(token) < 32 {
			return nil, invalid
		}
	}
	client := &http.Client{Timeout: 5 * time.Second, CheckRedirect: noRedirect}
	return func(ctx context.Context, id int64) error {
		req, err := http.NewRequestWithContext(ctx, http.MethodDelete, fmt.Sprintf("%s/internal/users/%d", base, id), nil)
		if err != nil {
			return errors.New("could not create auth lifecycle request")
		}
		req.Header.Set("Authorization", "Bearer "+token)
		resp, err := client.Do(req)
		if err != nil {
			return errors.New("auth lifecycle request failed")
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusNoContent {
			return fmt.Errorf("auth lifecycle synchronization returned status %d", resp.StatusCode)
		}
		return nil
	}, nil
}

func skipExternal(context.Context, int64) error { return nil }

func noRedirect(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

func imageEraser() (eraseExternal, error) {
	endpoint := strings.TrimSpace(os.Getenv("R2_ENDPOINT"))
	bucket := strings.TrimSpace(os.Getenv("R2_BUCKET"))
	key := strings.TrimSpace(os.Getenv("R2_ACCESS_KEY_ID"))
	secret := strings.TrimSpace(os.Getenv("R2_SECRET_ACCESS_KEY"))
	if endpoint == "" && bucket == "" && key == "" && secret == "" {
		return skipExternal, nil
	}
	if endpoint == "" || bucket == "" || key == "" || secret == "" {
		return nil, errors.New("R2 task image settings are incomplete")
	}
	client := s3.NewFromConfig(aws.Config{
		Region: "auto", BaseEndpoint: aws.String(endpoint),
		Credentials:                credentials.NewStaticCredentialsProvider(key, secret, ""),
		HTTPClient:                 &http.Client{Timeout: 20 * time.Second, CheckRedirect: noRedirect},
		RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
	}, func(options *s3.Options) {
		options.UsePathStyle = true
	})
	return func(ctx context.Context, id int64) error {
		for _, prefix := range []string{"task-image-uploads", "task-image-failures", "task-images"} {
			pages := s3.NewListObjectsV2Paginator(client, &s3.ListObjectsV2Input{
				Bucket: &bucket, Prefix: aws.String(fmt.Sprintf("%s/%d/", prefix, id)),
			})
			for pages.HasMorePages() {
				page, err := pages.NextPage(ctx)
				if err != nil {
					return errors.New("cannot list account images")
				}
				if len(page.Contents) == 0 {
					continue
				}
				objects := make([]types.ObjectIdentifier, 0, len(page.Contents))
				for _, object := range page.Contents {
					objects = append(objects, types.ObjectIdentifier{Key: object.Key})
				}
				result, err := client.DeleteObjects(ctx, &s3.DeleteObjectsInput{
					Bucket: &bucket, Delete: &types.Delete{Objects: objects, Quiet: aws.Bool(true)},
				})
				if err != nil || len(result.Errors) > 0 {
					return errors.New("could not delete all account images")
				}
			}
		}
		return nil
	}, nil
}
