package main

import (
	"strings"
	"testing"
	"time"

	ical "github.com/emersion/go-ical"
)

func testCalendar(t *testing.T, lines string) ical.Event {
	t.Helper()
	raw := "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\n" + strings.ReplaceAll(lines, "\n", "\r\n") + "\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
	cal, err := ical.NewDecoder(strings.NewReader(raw)).Decode()
	if err != nil {
		t.Fatal(err)
	}
	return cal.Events()[0]
}

func testDay(t *testing.T, value string) time.Time {
	t.Helper()
	day, err := time.ParseInLocation(time.DateOnly, value, jst)
	if err != nil {
		t.Fatal(err)
	}
	return day
}

func TestSchoolCalendarOverlap(t *testing.T) {
	cases := []struct {
		name, properties string
		want             []bool
	}{
		{"UTC to JST", "DTSTART:20260921T140000Z\nDTEND:20260921T160000Z", []bool{true, true, false}},
		{"exclusive midnight", "DTSTART:20260921T130000\nDTEND:20260922T000000", []bool{true, false, false}},
		{"all day", "DTSTART;VALUE=DATE:20260921\nDTEND;VALUE=DATE:20260923", []bool{true, true, false}},
		{"duration", "DTSTART:20260921T230000\nDURATION:PT2H", []bool{true, true, false}},
		{"timed without end", "DTSTART:20260921T230000", []bool{true, false, false}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			event := testCalendar(t, tc.properties)
			for i, wanted := range tc.want {
				day := testDay(t, "2026-09-21").AddDate(0, 0, i)
				got, err := eventOnDay(event, day)
				if err != nil || got != wanted {
					t.Fatalf("%s: got %t, %v; want %t", day, got, err, wanted)
				}
			}
		})
	}
}

func TestRecurringHolidayIncludesAndExcludesDates(t *testing.T) {
	event := testCalendar(t, `DTSTART;VALUE=DATE:20030915
DTEND;VALUE=DATE:20030916
RRULE:FREQ=YEARLY;BYMONTH=9;BYDAY=3MO;UNTIL=20271231
EXDATE;VALUE=DATE:20250915
RDATE;VALUE=DATE:20260922,20260923`)
	for date, want := range map[string]bool{
		"2025-09-15": false, "2026-09-21": true, "2026-09-22": true,
		"2026-09-23": true, "2026-09-24": false,
	} {
		got, err := holidayOnDay(event, testDay(t, date))
		if err != nil || got != want {
			t.Errorf("%s: got %t, %v; want %t", date, got, err, want)
		}
	}
}
