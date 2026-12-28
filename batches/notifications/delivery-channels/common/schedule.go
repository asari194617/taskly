package common

import (
	"errors"
	"os"
	"time"
)

// DigestTime uses the original schedule slot across retries. Standalone and
// legacy callers can omit the slot and use their current time.
func DigestTime(now time.Time) (time.Time, error) {
	if raw := os.Getenv("TASKLY_SCHEDULED_AT"); raw != "" {
		var err error
		now, err = time.Parse(time.RFC3339Nano, raw)
		if err != nil {
			return time.Time{}, errors.New("TASKLY_SCHEDULED_AT must be an RFC3339 timestamp")
		}
	} else if os.Getenv("TASKLY_DAGU_JOBS_ENABLED") == "1" {
		return time.Time{}, errors.New("start the digest workflow with a scheduled slot")
	}
	return now.In(time.FixedZone("JST", 9*60*60)), nil
}
