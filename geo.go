package main

import (
	"compress/gzip"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/oschwald/maxminddb-golang"
)

type Geo struct{ db *maxminddb.Reader }

// openGeo öppnar en mmdb-fil och hämtar DB-IP City Lite (gratis, ingen nyckel) om den saknas.
// Utan databas hamnar besökare på en slumpad (IP-sådd) plats.
func openGeo(path string) *Geo {
	if _, err := os.Stat(path); err != nil {
		month := time.Now().UTC()
		log.Println("hämtar geoip-databas ...")
		if err = download(month, path); err != nil {
			// Månadens fil kan dröja någon dag.
			err = download(month.AddDate(0, 0, -month.Day()), path)
		}
		if err != nil {
			log.Println("geoip:", err)
			return &Geo{}
		}
	}
	db, err := maxminddb.Open(path)
	if err != nil {
		log.Println("geoip:", err)
		return &Geo{}
	}
	return &Geo{db}
}

func download(month time.Time, path string) error {
	c := http.Client{Timeout: 3 * time.Minute}
	res, err := c.Get("https://download.db-ip.com/free/dbip-city-lite-" + month.Format("2006-01") + ".mmdb.gz")
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("db-ip svarade %s", res.Status)
	}
	z, err := gzip.NewReader(res.Body)
	if err != nil {
		return err
	}
	if err = os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.Create(path + ".tmp")
	if err != nil {
		return err
	}
	_, err = io.Copy(f, z)
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		os.Remove(path + ".tmp")
		return err
	}
	return os.Rename(path+".tmp", path)
}

func (g *Geo) lookup(ip net.IP) (lat, lon float64, ok bool) {
	if g.db == nil || ip == nil {
		return
	}
	var r struct {
		Location struct {
			Lat *float64 `maxminddb:"latitude"`
			Lon *float64 `maxminddb:"longitude"`
		} `maxminddb:"location"`
	}
	if g.db.Lookup(ip, &r) != nil || r.Location.Lat == nil || r.Location.Lon == nil {
		return
	}
	return *r.Location.Lat, *r.Location.Lon, true
}
