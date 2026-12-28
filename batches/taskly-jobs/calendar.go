package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	ical "github.com/emersion/go-ical"
	"github.com/teambition/rrule-go"
)

func dayStart(at time.Time, loc *time.Location) time.Time {
	at = at.In(loc)
	return time.Date(at.Year(), at.Month(), at.Day(), 0, 0, 0, 0, loc)
}

func fetchCalendar(ctx context.Context, address string) ([]ical.Event, error) {
	if strings.TrimSpace(address) == "" {
		return nil, nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, errors.New("invalid calendar URL")
	}
	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, errors.New("calendar request failed")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("calendar returned status %d", resp.StatusCode)
	}
	cal, err := ical.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode()
	if err != nil {
		return nil, errors.New("calendar response is not valid iCalendar")
	}
	return cal.Events(), nil
}

func eventOnDay(e ical.Event, day time.Time) (bool, error) {
	start, err := e.DateTimeStart(jst)
	if err != nil || start.IsZero() {
		return false, err
	}
	end, err := e.DateTimeEnd(jst)
	if err != nil {
		return false, err
	}
	if end.Equal(start) && e.Props.Get(ical.PropDateTimeEnd) == nil && e.Props.Get(ical.PropDuration) == nil {
		return !start.Before(day) && start.Before(day.AddDate(0, 0, 1)), nil
	}
	return end.After(start) && start.Before(day.AddDate(0, 0, 1)) && end.After(day), nil
}

func holidayOnDay(e ical.Event, day time.Time) (bool, error) {
	start, err := e.DateTimeStart(jst)
	if err != nil || start.IsZero() {
		return false, err
	}
	duration := 24 * time.Hour
	if p := e.Props.Get(ical.PropDateTimeEnd); p != nil {
		end, err := p.DateTime(start.Location())
		if err != nil {
			return false, err
		}
		duration = end.Sub(start)
	}
	if duration <= 0 {
		return false, nil
	}
	set := &rrule.Set{}
	set.DTStart(start)
	if p := e.Props.Get(ical.PropRecurrenceRule); p != nil {
		options, err := rrule.StrToROptionInLocation(p.Value, start.Location())
		if err != nil {
			return false, err
		}
		options.Dtstart = start
		rule, err := rrule.NewRRule(*options)
		if err != nil {
			return false, err
		}
		set.RRule(rule)
	} else {
		set.RDate(start)
	}
	for name, add := range map[string]func(time.Time){
		ical.PropRecurrenceDates: set.RDate, ical.PropExceptionDates: set.ExDate,
	} {
		for _, prop := range e.Props.Values(name) {
			for raw := range strings.SplitSeq(prop.Value, ",") {
				prop.Value = raw
				at, err := prop.DateTime(start.Location())
				if err != nil {
					return false, err
				}
				add(at)
			}
		}
	}
	// The holiday feed defines civil dates in each event's timezone.
	from := time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, start.Location())
	for _, at := range set.Between(from.Add(-duration), from.AddDate(0, 0, 1), false) {
		if at.Add(duration).After(from) {
			return true, nil
		}
	}
	return false, nil
}

func isHoliday(ctx context.Context, day time.Time) (bool, error) {
	if day.Weekday() == time.Saturday || day.Weekday() == time.Sunday {
		return true, nil
	}
	events, err := fetchCalendar(ctx, env("JAPAN_HOLIDAYS_ICS_URL", "https://one.webcal.jp/JapanHolidays/"))
	if err != nil {
		return false, err
	}
	for _, e := range events {
		holiday, err := holidayOnDay(e, day)
		if err != nil || holiday {
			return holiday, err
		}
	}
	return false, nil
}

func schoolEvents(ctx context.Context, day time.Time) ([]ical.Event, error) {
	events, err := fetchCalendar(ctx, env("SCHOOL_CAL_URL", ""))
	if err != nil {
		return nil, err
	}
	var result []ical.Event
	for _, event := range events {
		onDay, err := eventOnDay(event, day)
		if err != nil {
			return nil, err
		}
		if onDay {
			result = append(result, event)
		}
	}
	return result, nil
}
