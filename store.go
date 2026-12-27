package main

import (
	"crypto/rand"
	"database/sql"
	"log"
	"time"

	"github.com/lib/pq"
)

// Store är Postgres. En nil-Store betyder "bara minne" och alla uppslag blir tomma.
type Store struct{ db *sql.DB }

const schema = `
CREATE TABLE IF NOT EXISTS meta (key text PRIMARY KEY, value bytea NOT NULL);
CREATE TABLE IF NOT EXISTS travellers (
	id      bigserial PRIMARY KEY,
	token   text NOT NULL UNIQUE,
	ip_hash text NOT NULL,
	n       int  NOT NULL,
	lat float8 NOT NULL, lon float8 NOT NULL, hdg float8 NOT NULL, hue float8 NOT NULL,
	th  float8 NOT NULL DEFAULT 0, alt float8 NOT NULL DEFAULT 0, v float8 NOT NULL DEFAULT 0,
	created timestamptz NOT NULL DEFAULT now(),
	seen    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS travellers_ip   ON travellers (ip_hash, n);
CREATE INDEX IF NOT EXISTS travellers_seen ON travellers (seen DESC);
CREATE TABLE IF NOT EXISTS points (
	traveller bigint NOT NULL REFERENCES travellers ON DELETE CASCADE,
	th  float8 NOT NULL,
	alt real   NOT NULL,
	PRIMARY KEY (traveller, th)
);`

func openStore(url string) (*Store, error) {
	if url == "" {
		log.Println("DATABASE_URL saknas: kör i minnet, spåren försvinner vid omstart")
		return nil, nil
	}
	db, err := sql.Open("postgres", url)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(10)
	for i := 0; i < 10; i++ {
		if err = db.Ping(); err == nil {
			break
		}
		time.Sleep(time.Second)
	}
	if err == nil {
		_, err = db.Exec(schema)
	}
	return &Store{db}, err
}

// salt gör IP-hasharna oanvändbara utan databasen, men stabila mellan omstarter.
func (s *Store) salt() ([]byte, error) {
	salt := make([]byte, 32)
	if _, err := rand.Read(salt); err != nil || s == nil {
		return salt, err
	}
	if _, err := s.db.Exec(`INSERT INTO meta VALUES ('salt', $1) ON CONFLICT DO NOTHING`, salt); err != nil {
		return nil, err
	}
	err := s.db.QueryRow(`SELECT value FROM meta WHERE key = 'salt'`).Scan(&salt)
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
	}
	return out, nil
}

func (s *Store) loadKeys(t *Traveller) error {
	rows, err := s.db.Query(`SELECT th, alt FROM (
		SELECT th, alt FROM points WHERE traveller = $1 ORDER BY th DESC LIMIT $2) p ORDER BY th`, t.ID, maxKeys)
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
	return s.load(`ORDER BY seen DESC LIMIT $1`, n)
}

func (s *Store) byToken(token string) (*Traveller, error) {
	if s == nil {
		return nil, nil
	}
	return first(s.load(`WHERE token = $1`, token))
}

func (s *Store) byTokensAndIP(tokens []string, hash string) (*Traveller, error) {
	if s == nil {
		return nil, nil
	}
	return first(s.load(`WHERE token = ANY($1) AND ip_hash = $2 ORDER BY seen DESC LIMIT 1`, pq.Array(tokens), hash))
}

func (s *Store) summaries(tokens []string) (list []summary, err error) {
	rows, err := s.db.Query(`SELECT token, id, hue, th FROM travellers WHERE token = ANY($1)`, pq.Array(tokens))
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
	err = s.db.QueryRow(`SELECT coalesce(max(n) + 1, 0) FROM travellers WHERE ip_hash = $1`, hash).Scan(&n)
	return
}

func first(ts []*Traveller, err error) (*Traveller, error) {
	if err != nil || len(ts) == 0 {
		return nil, err
	}
	return ts[0], nil
}

func (s *Store) insert(t *Traveller) error {
	return s.db.QueryRow(`WITH t AS (
			INSERT INTO travellers (token, ip_hash, n, lat, lon, hdg, hue)
			VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id
		), p AS (INSERT INTO points SELECT id, 0, 0 FROM t)
		SELECT id FROM t`, t.Token, t.IPHash, t.N, t.Lat, t.Lon, t.Hdg, t.Hue).Scan(&t.ID)
}

func (s *Store) save(t *Traveller) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if t.wipe {
		if _, err = tx.Exec(`DELETE FROM points WHERE traveller = $1`, t.ID); err != nil {
			return err
		}
	}
	if len(t.pending) > 0 {
		th, alt := make([]float64, len(t.pending)), make([]float64, len(t.pending))
		for i, k := range t.pending {
			th[i], alt[i] = k.Th, k.Alt
		}
		if _, err = tx.Exec(`INSERT INTO points SELECT $1, * FROM unnest($2::float8[], $3::float8[]) ON CONFLICT DO NOTHING`,
			t.ID, pq.Array(th), pq.Array(alt)); err != nil {
			return err
		}
	}
	if _, err = tx.Exec(`UPDATE travellers SET lat=$2, lon=$3, th=$4, alt=$5, v=$6, seen=$7 WHERE id=$1`,
		t.ID, t.Lat, t.Lon, t.Th, t.Alt, t.V, t.Seen); err != nil {
		return err
	}
	return tx.Commit()
}
