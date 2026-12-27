package main

import (
	"database/sql"
	"errors"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	dcCommon "github.com/asari194617/taskly/batches/notifications/delivery-channels/common"
	_ "github.com/go-sql-driver/mysql"
)

const defaultStateDirectory = "/opt/airflow/backups/discord-delivery"

func run() error {
	directory := os.Getenv("DISCORD_DELIVERY_STATE_DIR")
	if directory == "" {
		directory = defaultStateDirectory
	}
	if len(os.Args) > 1 {
		if os.Args[1] != "resolve" {
			return errors.New("unknown Discord delivery command")
		}
		return resolveDelivery(directory, os.Args[2:])
	}
	webhook := strings.TrimSpace(os.Getenv("DISCORD_WEBHOOK_URL"))
	if webhook == "" {
		log.Println("DISCORD_WEBHOOK_URL not set; skipping discord delivery")
		return nil
	}
	target, err := discordWebhook(webhook)
	if err != nil {
		return err
	}
	at, err := time.Parse(time.RFC3339Nano, os.Getenv("DISCORD_SCHEDULED_AT"))
	if err != nil {
		return errors.New("DISCORD_SCHEDULED_AT must be an RFC3339 timestamp")
	}
	at = at.In(time.FixedZone("JST", 9*60*60))
	slot := at.Format(time.DateOnly) + "-am"
	if at.Hour() >= 12 {
		slot = at.Format(time.DateOnly) + "-pm"
	}
	client := &http.Client{
		Timeout: 10 * time.Second,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	if err := deliverSlot(directory, slot, target, client, func() ([]discordPayload, error) {
		return loadPayloads(slot, at)
	}); err != nil {
		return err
	}
	log.Printf("Discord delivery %s complete", slot)
	return nil
}

func loadPayloads(slot string, at time.Time) ([]discordPayload, error) {
	dsn := dcCommon.BuildDSN(dcCommon.MySQLConfig{
		User:     os.Getenv("MYSQL_USER"),
		Password: os.Getenv("MYSQL_PASSWORD"),
		Host:     os.Getenv("DB_HOST"),
		Port:     os.Getenv("DB_PORT"),
		Database: os.Getenv("MYSQL_DATABASE"),
	})
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		return nil, err
	}
	defer db.Close()

	tasks, err := dcCommon.FetchDueTasks(db, at)
	if err != nil {
		return nil, err
	}
	if len(tasks) == 0 {
		log.Println("no due tasks; skip discord")
		return nil, nil
	}

	uIds, devicePrefs, typePrefs, err := dcCommon.LoadEligibleUsersAndPrefs(db, dcCommon.UserDevicePrefs{Email: true, WebPush: false}, map[string]bool{"TASK": true, "DAYSHIFT": true})
	if err != nil {
		return nil, err
	}

	for _, uid := range uIds {
		if tp, ok := typePrefs[uid]; ok {
			if !tp["TASK"] {
				continue
			}
		}
		pf := devicePrefs[uid]
		if pf.Email || pf.WebPush {
			return buildPayloads(slot, at, tasks), nil
		}
	}
	log.Println("no eligible users for TASK; skipping discord")
	return nil, nil
}
