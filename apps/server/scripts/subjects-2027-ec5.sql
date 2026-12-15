-- Course names and codes: https://syllabus.kosen-k.go.jp/Pages/PublicSubjects?school_id=16&department_id=14&year=2026&lang=ja
-- Start dates are provisional JST dates based on the 2026 school calendar.
-- Expiry is exclusive: courses are available through September 30, 2027 or March 31, 2028.
-- Run with the mysql batch client, stopping on the first SQL error.
CREATE TEMPORARY TABLE syllabus_2027_ec5 (
  course_code varchar(7) NOT NULL PRIMARY KEY,
  name_ja varchar(255) NOT NULL,
  is_elective boolean NOT NULL,
  starts_at datetime(3) NOT NULL,
  expires_at datetime(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO syllabus_2027_ec5 (course_code, name_ja, is_elective, starts_at, expires_at)
VALUES
  ('14-0094', '保健体育', 0, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0095', '卒業研究', 0, '2027-04-07 00:00:00', '2028-04-01 00:00:00'),
  ('14-0096', '計測システム工学', 0, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0097', 'センサー工学', 1, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0098', '経済学', 1, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0099', '哲学', 1, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0100', '歴史学', 1, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0101', '英語ⅤA', 1, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0102', '中国語', 1, '2027-04-07 00:00:00', '2028-04-01 00:00:00'),
  ('14-0103', '韓国語', 1, '2027-04-07 00:00:00', '2028-04-01 00:00:00'),
  ('14-0104', '英語特講', 1, '2027-04-07 00:00:00', '2028-04-01 00:00:00'),
  ('14-0106', '英語ⅤC', 1, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0107', '英語ⅤD', 1, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0109', '独語Ⅱ', 1, '2027-04-07 00:00:00', '2028-04-01 00:00:00'),
  ('14-0110', 'プログラミング演習Ⅱ', 1, '2027-08-11 00:00:00', '2028-04-01 00:00:00'),
  ('14-0111', 'コンピュータネットワーク', 1, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0112', 'ネットワークプログラミング', 1, '2027-09-25 00:00:00', '2028-04-01 00:00:00'),
  ('14-0113', 'データ通信工学', 1, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0114', '応用数学Ⅱ', 0, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0115', '統計学', 0, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0116', '材料力学Ⅱ', 1, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0117', '物理学ⅡＡ', 0, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0118', '物理学ⅡB', 1, '2027-09-25 00:00:00', '2028-04-01 00:00:00'),
  ('14-0119', '科学技術英語Ⅱ', 0, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0120', '制御工学Ⅱ', 1, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0121', '線形制御', 1, '2027-04-07 00:00:00', '2027-10-01 00:00:00'),
  ('14-0122', 'ロボット工学', 1, '2027-09-25 00:00:00', '2028-04-01 00:00:00');

START TRANSACTION;

-- Move the rows installed by the initial 2026 import while preserving subject IDs.
UPDATE subjects s
JOIN syllabus_2027_ec5 c ON c.course_code = s.course_code
SET s.academic_year = 2027, s.starts_at = c.starts_at, s.expires_at = c.expires_at
WHERE s.academic_year = 2026;

-- A fresh database can use the same script. Re-running it keeps existing 2027 rows.
INSERT INTO subjects (academic_year, course_code, name_ja, is_elective, starts_at, expires_at)
SELECT 2027, course_code, name_ja, is_elective, starts_at, expires_at
FROM syllabus_2027_ec5
ORDER BY course_code
ON DUPLICATE KEY UPDATE id = subjects.id;

COMMIT;

DROP TEMPORARY TABLE syllabus_2027_ec5;
