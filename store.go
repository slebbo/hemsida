package main

import (
	"crypto/rand"
	"database/sql"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"
)

// Store är MariaDB/MySQL. En nil-Store betyder "bara minne" och alla uppslag blir tomma.
type Store struct{ db *sql.DB }

var schema = []string{
	`CREATE TABLE IF NOT EXISTS meta (
		name  varchar(32) PRIMARY KEY,
		value varbinary(255) NOT NULL
	) ENGINE=InnoDB`,
	`CREATE TABLE IF NOT EXISTS travellers (
		id      bigint AUTO_INCREMENT PRIMARY KEY,
		token   char(32) NOT NULL UNIQUE,
		ip_hash char(32) NOT NULL,
		n       int NOT NULL,
		lat double NOT NULL, lon double NOT NULL, hdg double NOT NULL, hue double NOT NULL,
		th  double NOT NULL DEFAULT 0, alt double NOT NULL DEFAULT 0, v double NOT NULL DEFAULT 0,
		created datetime(3) NOT NULL, -- UTC
		seen    datetime(3) NOT NULL, -- UTC
		KEY travellers_ip (ip_hash, n),
		KEY travellers_seen (seen)
	) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`,
	`CREATE TABLE IF NOT EXISTS points (
		traveller bigint NOT NULL,
		th  double NOT NULL,
		alt float  NOT NULL,
		PRIMARY KEY (traveller, th),
		FOREIGN KEY (traveller) REFERENCES travellers (id) ON DELETE CASCADE
	) ENGINE=InnoDB`,
	`CREATE TABLE IF NOT EXISTS turns (
		traveller bigint NOT NULL,
		th   double  NOT NULL,
		turn tinyint NOT NULL,
		lat double NOT NULL, lon double NOT NULL, hdg double NOT NULL,
		PRIMARY KEY (traveller, th),
		FOREIGN KEY (traveller) REFERENCES travellers (id) ON DELETE CASCADE
	) ENGINE=InnoDB`,
}

// openStore tar en DSN: user:pass@tcp(127.0.0.1:3306)/databas
func openStore(dsn string) (*Store, error) {
	if dsn == "" {
		log.Println("DATABASE_URL saknas: kör i minnet, spåren försvinner vid omstart")
		return nil, nil
	}
	cfg, err := mysql.ParseDSN(dsn)
	if err != nil {
		return nil, fmt.Errorf("DATABASE_URL ska se ut som user:pass@tcp(127.0.0.1:3306)/databas: %w", err)
	}
	cfg.ParseTime = true
	cfg.Loc = time.UTC
	cfg.InterpolateParams = true // en tur till databasen per fråga i stället för tre
	conn, err := mysql.NewConnector(cfg)
	if err != nil {
		return nil, err
	}
	db := sql.OpenDB(conn)
	db.SetMaxOpenConns(10)
	db.SetConnMaxLifetime(3 * time.Minute)
	for i := 0; i < 10; i++ {
		if err = db.Ping(); err == nil {
			break
		}
		time.Sleep(time.Second)
	}
	if err != nil {
		return nil, err
	}
	for _, q := range schema {
		if _, err = db.Exec(q); err != nil {
			return nil, err
		}
	}
	return &Store{db}, nil
}

// in ger "?, ?, ?" och argumenten till ett IN-villkor.
func in(tokens []string) (string, []interface{}) {
	args := make([]interface{}, len(tokens))
	for i, t := range tokens {
		args[i] = t
	}
	return strings.TrimSuffix(strings.Repeat("?, ", len(tokens)), ", "), args
}

// salt gör IP-hasharna oanvändbara utan databasen, men stabila mellan omstarter.
func (s *Store) salt() ([]byte, error) {
	salt := make([]byte, 32)
	if _, err := rand.Read(salt); err != nil || s == nil {
		return salt, err
	}
	if _, err := s.db.Exec(`INSERT IGNORE INTO meta (name, value) VALUES ('salt', ?)`, salt); err != nil {
		return nil, err
	}
	err := s.db.QueryRow(`SELECT value FROM meta WHERE name = 'salt'`).Scan(&salt)
	return salt, err
}

func (s *Store) load(where string, args ...interface{}) ([]*Traveller, error) {
	rows, err := s.db.Query(`SELECT id, token, ip_hash, n, lat, lon, hdg, hue, th, alt, v, seen FROM travellers `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Traveller
	for rows.Next() {
		t := &Traveller{}
		if err := rows.Scan(&t.ID, &t.Token, &t.IPHash, &t.N, &t.Lat, &t.Lon, &t.Hdg, &t.Hue, &t.Th, &t.Alt, &t.V, &t.Seen); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, t := range out {
		if err := s.loadKeys(t); err != nil {
			return nil, err
		}
		if err := s.loadSegs(t); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (s *Store) loadSegs(t *Traveller) error {
	rows, err := s.db.Query(`SELECT th, turn, lat, lon, hdg FROM (
		SELECT * FROM turns WHERE traveller = ? ORDER BY th DESC LIMIT ?) p ORDER BY th`, t.ID, maxSegs)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var g Seg
		if err := rows.Scan(&g.Th, &g.Turn, &g.Lat, &g.Lon, &g.Hdg); err != nil {
			return err
		}
		t.segs = append(t.segs, g)
	}
	if len(t.segs) < maxSegs { // hela vägen är med, börja från starten
		t.segs = append([]Seg{t.start()}, t.segs...)
	}
	return rows.Err()
}

func (s *Store) loadKeys(t *Traveller) error {
	rows, err := s.db.Query(`SELECT th, alt FROM (
		SELECT th, alt FROM points WHERE traveller = ? ORDER BY th DESC LIMIT ?) p ORDER BY th`, t.ID, maxKeys)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var k Key
		if err := rows.Scan(&k.Th, &k.Alt); err != nil {
			return err
		}
		t.keys = append(t.keys, k)
	}
	return rows.Err()
}

func (s *Store) recent(n int) ([]*Traveller, error) {
	if s == nil {
		return nil, nil
	}
	return s.load(`ORDER BY seen DESC LIMIT ?`, n)
}

func (s *Store) byToken(token string) (*Traveller, error) {
	if s == nil {
		return nil, nil
	}
	return first(s.load(`WHERE token = ?`, token))
}

func (s *Store) byTokensAndIP(tokens []string, hash string) (*Traveller, error) {
	if s == nil {
		return nil, nil
	}
	marks, args := in(tokens)
	return first(s.load(`WHERE token IN (`+marks+`) AND ip_hash = ? ORDER BY seen DESC LIMIT 1`, append(args, hash)...))
}

func (s *Store) summaries(tokens []string) (list []summary, err error) {
	marks, args := in(tokens)
	rows, err := s.db.Query(`SELECT token, id, hue, th FROM travellers WHERE token IN (`+marks+`)`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var x summary
		if err := rows.Scan(&x.Token, &x.ID, &x.Hue, &x.Th); err != nil {
			return nil, err
		}
		list = append(list, x)
	}
	return list, rows.Err()
}

// nextN ger nästa lediga löpnummer för en IP.
func (s *Store) nextN(hash string) (n int, err error) {
	err = s.db.QueryRow(`SELECT coalesce(max(n) + 1, 0) FROM travellers WHERE ip_hash = ?`, hash).Scan(&n)
	return
}

func first(ts []*Traveller, err error) (*Traveller, error) {
	if err != nil || len(ts) == 0 {
		return nil, err
	}
	return ts[0], nil
}

func (s *Store) insert(t *Traveller) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`INSERT INTO travellers (token, ip_hash, n, lat, lon, hdg, hue, created, seen)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, t.Token, t.IPHash, t.N, t.Lat, t.Lon, t.Hdg, t.Hue, t.Seen, t.Seen)
	if err != nil {
		return err
	}
	if t.ID, err = res.LastInsertId(); err != nil {
		return err
	}
	if _, err = tx.Exec(`INSERT INTO points (traveller, th, alt) VALUES (?, 0, 0)`, t.ID); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) save(t *Traveller) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if t.wipe {
		for _, table := range []string{"points", "turns"} {
			if _, err = tx.Exec(`DELETE FROM `+table+` WHERE traveller = ?`, t.ID); err != nil {
				return err
			}
		}
	}
	var points, turns []interface{}
	for _, k := range t.pending {
		points = append(points, t.ID, k.Th, k.Alt)
	}
	for _, g := range t.pendingSegs {
		turns = append(turns, t.ID, g.Th, g.Turn, g.Lat, g.Lon, g.Hdg)
	}
	if err = insertRows(tx, `points (traveller, th, alt)`, 3, points); err != nil {
		return err
	}
	if err = insertRows(tx, `turns (traveller, th, turn, lat, lon, hdg)`, 6, turns); err != nil {
		return err
	}
	if _, err = tx.Exec(`UPDATE travellers SET lat=?, lon=?, th=?, alt=?, v=?, seen=? WHERE id=?`,
		t.Lat, t.Lon, t.Th, t.Alt, t.V, t.Seen, t.ID); err != nil {
		return err
	}
	return tx.Commit()
}

// insertRows lägger in många rader per fråga. args är alla rader efter varandra.
func insertRows(tx *sql.Tx, into string, cols int, args []interface{}) error {
	row := "(" + strings.TrimSuffix(strings.Repeat("?, ", cols), ", ") + "), "
	for len(args) > 0 {
		n := min(len(args), 1000*cols)
		marks := strings.TrimSuffix(strings.Repeat(row, n/cols), ", ")
		if _, err := tx.Exec(`INSERT IGNORE INTO `+into+` VALUES `+marks, args[:n]...); err != nil {
			return err
		}
		args = args[n:]
	}
	return nil
}
