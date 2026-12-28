package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/go-sql-driver/mysql"
)

var jst = time.FixedZone("JST", 9*60*60)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:]); err != nil {
		log.Fatal(err)
	}
}

func run(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return errors.New("expected a job name")
	}
	switch args[0] {
	case "report":
		if len(args) != 3 || (args[2] != "success" && args[2] != "failure") {
			return errors.New("expected report JOB success|failure")
		}
		outcome := args[2]
		if os.Getenv("DAG_FAILED_STEPS") != "" {
			outcome = "failure"
		}
		reportRun(ctx, args[1], outcome)
		return nil
	case "backup-freshness":
		metrics := append(backupMetrics(time.Now()), "taskly.dagu.scheduler.heartbeat:1|g|#workflow:backup_freshness")
		sendMetrics(ctx, metrics...)
		return nil
	case "health":
		if len(args) < 2 {
			return errors.New("expected health URLs")
		}
		return probeHealth(ctx, args[1:])
	case "moderation":
		cmd := exec.CommandContext(ctx, "moderation")
		cmd.Env = append(os.Environ(), "ADMIN_REVIEW_URL="+strings.TrimRight(env("WEB_URL", "http://localhost:3063"), "/")+"/admin/moderation")
		cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
		return cmd.Run()
	case "smoke":
		fmt.Println("Taskly job runner is ready")
		return nil
	case "account-erasure", "day-shift-increment", "day-shift-notify":
	default:
		return errors.New("unknown Taskly job")
	}

	db, err := openDB()
	if err != nil {
		return err
	}
	defer db.Close()
	switch args[0] {
	case "account-erasure":
		return eraseAccounts(ctx, db, time.Now().UTC())
	default:
		slot := time.Now()
		if raw := os.Getenv("TASKLY_SCHEDULED_AT"); raw != "" {
			slot, err = time.Parse(time.RFC3339Nano, raw)
			if err != nil {
				return errors.New("TASKLY_SCHEDULED_AT must be an RFC3339 timestamp")
			}
		} else if os.Getenv("TASKLY_DAGU_JOBS_ENABLED") == "1" {
			return errors.New("start the day-shift workflow with a scheduled slot")
		}
		today := dayStart(slot, jst)
		if args[0] == "day-shift-increment" {
			return incrementDayShift(ctx, db, today)
		}
		return notifyDayShift(ctx, db, today)
	}
}

func openDB() (*sql.DB, error) {
	cfg := mysql.NewConfig()
	cfg.Net = "tcp"
	cfg.Addr = net.JoinHostPort(env("DB_HOST", env("MYSQL_HOST", "db")), env("DB_PORT", env("MYSQL_PORT", "3306")))
	cfg.User = env("DB_USER", os.Getenv("MYSQL_USER"))
	cfg.Passwd = env("DB_PASSWORD", os.Getenv("MYSQL_PASSWORD"))
	cfg.DBName = env("DB_NAME", os.Getenv("MYSQL_DATABASE"))
	if cfg.User == "" || cfg.DBName == "" {
		return nil, errors.New("Taskly database user and name are required")
	}
	cfg.ParseTime = true
	cfg.Timeout = 10 * time.Second
	cfg.ReadTimeout = 30 * time.Second
	cfg.WriteTimeout = 30 * time.Second
	cfg.Params = map[string]string{"time_zone": "'+00:00'"}
	return sql.Open("mysql", cfg.FormatDSN())
}

func env(key, fallback string) string {
	if value := os.Getenv(key); strings.TrimSpace(value) != "" {
		return value
	}
	return fallback
}

func probeHealth(ctx context.Context, addresses []string) error {
	client := &http.Client{Timeout: 2 * time.Second, CheckRedirect: noRedirect}
	for _, address := range addresses {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
		if err != nil {
			return err
		}
		resp, err := client.Do(req)
		if err != nil {
			return err
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return fmt.Errorf("health probe at %s returned HTTP %d", address, resp.StatusCode)
		}
	}
	return nil
}
