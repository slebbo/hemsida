package main

import (
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"io"
	"io/fs"
	"log"
	"math"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"github.com/joho/godotenv"
)

//go:embed public
var embedded embed.FS

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func main() {
	if err := godotenv.Load(env("DOTENV_PATH", ".env")); err != nil {
		log.Println("ingen .env, använder miljövariabler och standardvärden")
	}

	store, err := openStore(os.Getenv("DATABASE_URL"))
	if err != nil {
		log.Fatal("databas: ", err)
	}
	geo := openGeo(env("GEOIP_DB", "data/geoip.mmdb"))
	hub, err := newHub(store, geo)
	if err != nil {
		log.Fatal("hub: ", err)
	}
	go hub.run()

	var files http.FileSystem
	if dir := os.Getenv("PUBLIC_DIR"); dir != "" {
		files = http.Dir(dir)
	} else {
		sub, _ := fs.Sub(embedded, "public")
		files = http.FS(sub)
	}
	static := http.FileServer(files)
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/vendor/") {
			w.Header().Set("Cache-Control", "public, max-age=604800")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		if r.URL.Path == "/" {
			serveIndex(w, files)
			return
		}
		static.ServeHTTP(w, r)
	})
	http.HandleFunc("/api/stream", hub.handleStream)
	http.HandleFunc("/api/input", hub.handleInput)
	http.HandleFunc("/api/up", hub.handleInput) // flikar som var öppna före svängarna
	http.HandleFunc("/api/origin", hub.handleOrigin)
	http.HandleFunc("/api/mine", hub.handleMine)

	go func() {
		sig := make(chan os.Signal, 1)
		signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
		<-sig
		hub.flush()
		os.Exit(0)
	}()

	// Bara lokalt som standard, nginx står framför.
	addr := net.JoinHostPort(env("HOST", "127.0.0.1"), env("PORT", "8080"))
	log.Println("kör på", addr)
	log.Fatal(http.ListenAndServe(addr, nil))
}

// serveIndex länkar till app.js med innehållets hash i adressen, så att en ny version
// syns direkt även om Cloudflare eller webbläsaren har cachat den gamla.
func serveIndex(w http.ResponseWriter, files http.FileSystem) {
	index, err := readFile(files, "/index.html")
	app, err2 := readFile(files, "/app.js")
	texts, err3 := readFile(files, "/i18n.js")
	if err != nil || err2 != nil || err3 != nil {
		log.Println("index:", err, err2, err3)
		http.Error(w, "sidan saknas", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	link := fmt.Sprintf(`src="/app.js?v=%x"`, crc32.ChecksumIEEE(append(app, texts...)))
	w.Write(bytes.Replace(index, []byte(`src="/app.js"`), []byte(link), 1))
}

func readFile(files http.FileSystem, name string) ([]byte, error) {
	f, err := files.Open(name)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(f)
}

// clientIP litar bara på proxy-headers när anslutningen kommer från en lokal proxy.
func clientIP(r *http.Request) net.IP {
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	ip := net.ParseIP(host)
	if ip == nil || !(ip.IsLoopback() || ip.IsPrivate()) {
		return ip
	}
	if h := net.ParseIP(strings.TrimSpace(r.Header.Get(env("IP_HEADER", "X-Real-IP")))); h != nil {
		return h
	}
	// Sista posten är den som vår egen proxy lade till, resten kan klienten hitta på.
	parts := strings.Split(r.Header.Get("X-Forwarded-For"), ",")
	if h := net.ParseIP(strings.TrimSpace(parts[len(parts)-1])); h != nil {
		return h
	}
	return ip
}

func (h *Hub) handleStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming stöds inte", http.StatusInternalServerError)
		return
	}
	q := r.URL.Query()
	var tokens []string
	if list := q.Get("tokens"); list != "" {
		tokens = strings.Split(list, ",")
		if len(tokens) > maxTokens {
			tokens = tokens[:maxTokens]
		}
	}
	c, hello, err := h.join(q.Get("token"), tokens, clientIP(r))
	if err != nil {
		log.Println("join:", err)
		http.Error(w, "försök igen", http.StatusServiceUnavailable)
		return
	}
	defer h.leave(c)

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no") // nginx får inte buffra
	w.Write(hello)
	flusher.Flush()
	for {
		select {
		case msg, ok := <-c.out:
			if !ok {
				return // för långsam klient, den återansluter själv
			}
			if _, err := w.Write(msg); err != nil {
				return
			}
			flusher.Flush()
		case <-r.Context().Done():
			return
		}
	}
}

func readBody(w http.ResponseWriter, r *http.Request, v interface{}) bool {
	if r.Method != http.MethodPost {
		http.Error(w, "POST", http.StatusMethodNotAllowed)
		return false
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(v) != nil {
		http.Error(w, "ogiltig json", http.StatusBadRequest)
		return false
	}
	return true
}

func (h *Hub) handleInput(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Token string
		Up    bool
		Burn  bool
		Turn  int     // -1, 0, 1
		Th    float64 // var klienten var när den svängde
		Seq   int64   // tidsstämpel, så att omkastade anrop inte lämnar knappen intryckt
	}
	if !readBody(w, r, &b) {
		return
	}
	if b.Turn < -1 || b.Turn > 1 {
		http.Error(w, "ogiltig sväng", http.StatusBadRequest)
		return
	}
	h.setInput(b.Token, b.Up, b.Burn, b.Turn, b.Th, b.Seq)
	w.WriteHeader(http.StatusNoContent)
}

func (h *Hub) handleOrigin(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Token    string
		Lat, Lon float64
	}
	if !readBody(w, r, &b) {
		return
	}
	if math.Abs(b.Lat) > 90 || math.Abs(b.Lon) > 180 {
		http.Error(w, "ogiltig position", http.StatusBadRequest)
		return
	}
	if !h.setOrigin(b.Token, b.Lat, b.Lon) {
		http.Error(w, "du har redan åkt för långt", http.StatusConflict)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleMine beskriver gubbarna som webbläsaren har nycklar till.
func (h *Hub) handleMine(w http.ResponseWriter, r *http.Request) {
	var b struct{ Tokens []string }
	if !readBody(w, r, &b) {
		return
	}
	if len(b.Tokens) > maxTokens {
		b.Tokens = b.Tokens[:maxTokens]
	}
	list, err := h.mine(b.Tokens)
	if err != nil {
		log.Println("mine:", err)
		http.Error(w, "försök igen", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(list)
}

func event(name string, v interface{}) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		log.Println("json:", err)
	}
	return []byte(fmt.Sprintf("event: %s\ndata: %s\n\n", name, b))
}
