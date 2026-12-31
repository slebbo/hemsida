package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"log"
	"math"
	"net"
	"sync"
	"time"
)

// Alla åker med konstant fart. Ett spår är därför två kurvor över åkt vinkel (th): höjden,
// där vi sparar brytpunkter ("keys"), och svängarna, där vi sparar bågar ("segs", se path.go).
//
// Fysiken speglas i public/app.js (step). Ändra på båda ställena.
const (
	omega     = 2 * math.Pi / 86400 // rad/s, ett varv per dygn (~463 m/s)
	gravity   = 9.81                // m/s²
	climb     = 500.0               // m/s när knappen hålls in
	rocket    = 5000.0              // m/s, påskägget (se press i app.js)
	maxAlt    = 513880.0            // m
	fallKey   = 2.0                 // s mellan brytpunkter i fritt fall (~5 m fel)
	tickEvery = 100 * time.Millisecond

	maxTrails   = 300  // så många spår visas och hålls i minnet
	maxKeys     = 5000 // brytpunkter per spår i minnet
	maxPerIP    = 8    // samtidiga resenärer från samma IP
	maxClients  = 2000
	maxTokens   = 50   // gubbar per webbläsare, samma som i app.js
	originLimit = 0.02 // rad (~130 km), så länge kan man byta start till GPS
	jitterKm    = 20.0
)

type Key struct{ Th, Alt float64 }

type Traveller struct {
	ID            int64
	Token, IPHash string
	N             int
	Lat, Lon      float64
	Hdg, Hue      float64
	Th, Alt, V    float64
	Seen          time.Time

	keys           []Key
	segs           []Seg
	pending        []Key // ännu inte i databasen
	pendingSegs    []Seg
	wipe           bool // radera det gamla spåret före nästa sparning
	dirty          bool
	up             bool
	want           bool
	burn, wantBurn bool // raket
	seq            int64
	fall           float64
	conns          int
}

type client struct {
	t   *Traveller
	out chan []byte
}

type Hub struct {
	mu      sync.Mutex
	saveMu  sync.Mutex
	joinMu  sync.Mutex
	store   *Store
	geo     *Geo
	salt    []byte
	byToken map[string]*Traveller
	clients map[*client]bool
	nextID  int64
	newKeys [][3]float64
	newSegs [][6]float64
	changed bool
}

func newHub(s *Store, g *Geo) (*Hub, error) {
	salt, err := s.salt()
	if err != nil {
		return nil, err
	}
	h := &Hub{store: s, geo: g, salt: salt, byToken: map[string]*Traveller{}, clients: map[*client]bool{}}
	recent, err := s.recent(maxTrails)
	if err != nil {
		return nil, err
	}
	for _, t := range recent {
		h.byToken[t.Token] = t
	}
	return h, nil
}

// ---------- rörelse ----------

func (h *Hub) key(t *Traveller) {
	k := Key{t.Th, t.Alt}
	t.keys = append(t.keys, k)
	if len(t.keys) > maxKeys+500 {
		t.keys = append([]Key(nil), t.keys[500:]...)
	}
	if h.store != nil {
		t.pending = append(t.pending, k)
	}
	h.newKeys = append(h.newKeys, [3]float64{float64(t.ID), round(k.Th, 1e7), round(k.Alt, 1)})
}

func (h *Hub) step(t *Traveller, dt float64) {
	if t.want != t.up || t.up && t.burn != t.wantBurn {
		h.key(t)
		t.up, t.burn, t.V, t.fall = t.want, t.wantBurn, 0, 0
		if t.up {
			t.V = climb
			if t.burn {
				t.V = rocket
			}
		}
		h.changed = true
	}
	t.Th += omega * dt
	t.dirty = true
	if t.up {
		if t.Alt < maxAlt {
			t.Alt += t.V * dt
			if t.Alt >= maxAlt {
				t.Alt, t.V = maxAlt, 0
				h.key(t)
			}
		}
	} else if t.Alt > 0 {
		t.Alt += t.V*dt - gravity*dt*dt/2
		t.V -= gravity * dt
		t.fall += dt
		if t.Alt <= 0 {
			t.Alt, t.V = 0, 0
			h.key(t)
		} else if t.fall >= fallKey {
			t.fall = 0
			h.key(t)
		}
	}
}

func (h *Hub) run() {
	last := time.Now()
	for n := 1; ; n++ {
		time.Sleep(tickEvery)
		now := time.Now()
		dt := math.Min(now.Sub(last).Seconds(), 1)
		last = now

		h.mu.Lock()
		for _, t := range h.byToken {
			if t.conns > 0 {
				t.Seen = now
				h.step(t, dt)
			}
		}
		// Klienterna räknar själva mellan uppdateringarna, så 2 Hz räcker.
		if n%5 == 0 || h.changed || len(h.newKeys) > 0 {
			h.broadcastTick()
		}
		h.mu.Unlock()

		if n%50 == 0 {
			go h.flush()
		}
	}
}

func (h *Hub) broadcastTick() {
	states := [][5]float64{}
	for _, t := range h.byToken {
		if t.conns > 0 {
			up := 0.0
			if t.up {
				up = 1
			}
			states = append(states, [5]float64{float64(t.ID), round(t.Th, 1e7), round(t.Alt, 1), round(t.V, 10), up})
		}
	}
	h.broadcast(event("tick", map[string]interface{}{"t": states, "k": h.newKeys, "s": h.newSegs}))
	h.newKeys, h.newSegs, h.changed = nil, nil, false
}

func (h *Hub) broadcast(msg []byte) {
	for c := range h.clients {
		select {
		case c.out <- msg:
		default:
			delete(h.clients, c)
			close(c.out)
		}
	}
}

// ---------- besökare ----------

func (h *Hub) hashIP(ip net.IP) (string, []byte) {
	if ip4 := ip.To4(); ip4 != nil {
		ip = ip4
	} else if ip != nil {
		ip = ip.Mask(net.CIDRMask(64, 128)) // resten av en IPv6-adress roterar
	}
	m := hmac.New(sha256.New, h.salt)
	m.Write(ip)
	sum := m.Sum(nil)
	return hex.EncodeToString(sum[:16]), sum
}

// create ger en ny resenär där allt utom platsen är sått ur IP-adressen.
func (h *Hub) create(ip net.IP, hash string, seed []byte, n int) *Traveller {
	// Löpnumret n gör att nästa besökare från samma IP får egen färg, riktning och plats.
	s := sha256.Sum256(append(append([]byte(nil), seed...), byte(n), byte(n>>8)))
	unit := func(b []byte, i int) float64 { return float64(binary.BigEndian.Uint32(b[i:])) / (1 << 32) }

	lat, lon, ok := h.geo.lookup(ip)
	if ok {
		dist, dir := jitterKm*math.Sqrt(unit(s[:], 0)), 2*math.Pi*unit(s[:], 4)
		lat += dist * math.Cos(dir) / 111.2
		lon += dist * math.Sin(dir) / (111.2 * math.Max(0.01, math.Cos(lat*math.Pi/180)))
	} else {
		lat = math.Asin(2*unit(s[:], 0)-1) * 180 / math.Pi
		lon = 360*unit(s[:], 4) - 180
	}
	token := make([]byte, 16)
	rand.Read(token)
	return &Traveller{
		Token: hex.EncodeToString(token), IPHash: hash, N: n,
		Lat: round(math.Max(-90, math.Min(90, lat)), 1e5), Lon: round(lon, 1e5),
		Hdg: round(360*unit(s[:], 8), 100), Hue: math.Floor(360 * unit(s[:], 20)),
		Seen: time.Now(),
	}
}

// sameIP ger antal inne just nu från en IP och nästa lediga löpnummer bland spåren i minnet.
func (h *Hub) sameIP(hash string) (online, next int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, t := range h.byToken {
		if t.IPHash != hash {
			continue
		}
		if t.conns > 0 {
			online++
		}
		if t.N >= next {
			next = t.N + 1
		}
	}
	return
}

// join släpper in en besökare. token är gubben som redan är igång i fliken (återanslutning).
// tokens är webbläsarens alla gubbar, där den som hör till besökarens IP fortsätter.
// Passar ingen skapas en ny.
func (h *Hub) join(token string, tokens []string, ip net.IP) (*client, []byte, error) {
	hash, seed := h.hashIP(ip)
	h.mu.Lock()
	t := h.byToken[token]
	for _, tok := range tokens {
		if o := h.byToken[tok]; t == nil && o != nil && o.IPHash == hash {
			t = o
		}
	}
	h.mu.Unlock()
	var err error
	if t == nil && token != "" {
		if t, err = h.store.byToken(token); err != nil {
			return nil, nil, err
		}
	}
	if t == nil && len(tokens) > 0 {
		if t, err = h.store.byTokensAndIP(tokens, hash); err != nil {
			return nil, nil, err
		}
	}
	if t == nil {
		// En i taget, så att två nya från samma IP inte får samma löpnummer.
		h.joinMu.Lock()
		defer h.joinMu.Unlock()
		online, n := h.sameIP(hash)
		if online >= maxPerIP {
			return nil, nil, errors.New("för många från samma IP")
		}
		if h.store != nil {
			if n, err = h.store.nextN(hash); err != nil {
				return nil, nil, err
			}
		}
		t = h.create(ip, hash, seed, n)
		t.keys, t.segs = []Key{{0, 0}}, []Seg{t.start()}
		if h.store != nil {
			if err = h.store.insert(t); err != nil {
				return nil, nil, err
			}
		}
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.clients) >= maxClients {
		return nil, nil, errors.New("fullt")
	}
	if existing := h.byToken[t.Token]; existing != nil {
		t = existing
	} else {
		if t.ID == 0 {
			h.nextID++
			t.ID = h.nextID
		}
		h.byToken[t.Token] = t
	}
	t.conns++
	t.Seen = time.Now()
	if t.conns == 1 {
		h.broadcast(event("join", view(t)))
	}
	h.evict()

	all := make([]map[string]interface{}, 0, len(h.byToken))
	for _, o := range h.byToken {
		all = append(all, view(o))
	}
	c := &client{t: t, out: make(chan []byte, 64)}
	h.clients[c] = true
	return c, event("hello", map[string]interface{}{"you": t.ID, "token": t.Token, "all": all}), nil
}

type summary struct {
	Token string  `json:"token"`
	ID    int64   `json:"id"`
	Hue   float64 `json:"hue"`
	Th    float64 `json:"th"`
}

func (h *Hub) mine(tokens []string) ([]summary, error) {
	list := []summary{}
	var missing []string // inte i minnet, men kanske i databasen
	h.mu.Lock()
	for _, tok := range tokens {
		if t := h.byToken[tok]; t != nil {
			list = append(list, summary{t.Token, t.ID, t.Hue, t.Th})
		} else {
			missing = append(missing, tok)
		}
	}
	h.mu.Unlock()
	if h.store == nil || len(missing) == 0 {
		return list, nil
	}
	rest, err := h.store.summaries(missing)
	return append(list, rest...), err
}

func (h *Hub) leave(c *client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.clients[c] {
		delete(h.clients, c)
		close(c.out)
	}
	c.t.conns--
	if c.t.conns == 0 {
		c.t.want, c.t.wantBurn = false, false
		h.steer(c.t, 0, c.t.Th)
		h.broadcast(event("leave", map[string]interface{}{"id": c.t.ID, "th": c.t.Th, "alt": c.t.Alt}))
	}
}

// evict håller antalet spår i minnet nere. Klienterna behåller det de redan ritat.
func (h *Hub) evict() {
	for len(h.byToken) > maxTrails {
		var old *Traveller
		for _, t := range h.byToken {
			if t.conns == 0 && (h.store == nil || !t.dirty) && (old == nil || t.Seen.Before(old.Seen)) {
				old = t
			}
		}
		if old == nil {
			return
		}
		delete(h.byToken, old.Token)
	}
}

func (h *Hub) setInput(token string, up, burn bool, turn int, th float64, seq int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if t := h.byToken[token]; t != nil && t.conns > 0 && seq > t.seq {
		t.want, t.wantBurn, t.seq = up, up && burn, seq
		h.steer(t, turn, th)
	}
}

func (h *Hub) setOrigin(token string, lat, lon float64) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	t := h.byToken[token]
	if t == nil || t.Th > originLimit {
		return false
	}
	// ~1 km noggrannhet räcker, startpunkten syns för alla.
	t.Lat, t.Lon = round(lat, 100), round(lon, 100)
	t.Th, t.Alt, t.V, t.up = 0, 0, 0, false
	t.keys, t.pending, t.wipe, t.dirty = []Key{{0, 0}}, []Key{{0, 0}}, true, true
	t.segs, t.pendingSegs = []Seg{t.start()}, nil
	h.broadcastTick() // töm brytpunkter från det gamla spåret först
	h.broadcast(event("join", view(t)))
	return true
}

// ---------- sparning ----------

func (h *Hub) flush() {
	if h.store == nil {
		return
	}
	h.saveMu.Lock()
	defer h.saveMu.Unlock()

	h.mu.Lock()
	var live []*Traveller
	var copies []Traveller
	for _, t := range h.byToken {
		if t.dirty {
			live, copies = append(live, t), append(copies, *t)
			t.pending, t.pendingSegs, t.wipe, t.dirty = nil, nil, false, false
		}
	}
	h.mu.Unlock()

	for i := range copies {
		if err := h.store.save(&copies[i]); err != nil {
			log.Println("spara:", err)
			h.mu.Lock()
			t := live[i]
			if !t.wipe { // annars är det gamla ändå på väg bort
				t.pending = append(copies[i].pending, t.pending...)
				t.pendingSegs = append(copies[i].pendingSegs, t.pendingSegs...)
				t.wipe = copies[i].wipe
			}
			t.dirty = true
			h.mu.Unlock()
		}
	}
}

// view är det andra får se. Token och IP-hash är aldrig med.
func view(t *Traveller) map[string]interface{} {
	keys := make([]float64, 0, len(t.keys)*2)
	for _, k := range t.keys {
		keys = append(keys, round(k.Th, 1e7), round(k.Alt, 1))
	}
	segs := make([]float64, 0, len(t.segs)*5)
	for _, s := range t.segs {
		segs = append(segs, s.Th, float64(s.Turn), s.Lat, s.Lon, s.Hdg)
	}
	return map[string]interface{}{
		"id": t.ID, "lat": t.Lat, "lon": t.Lon, "hdg": t.Hdg, "hue": t.Hue,
		"th": t.Th, "alt": t.Alt, "v": t.V, "up": t.up, "on": t.conns > 0, "k": keys, "s": segs,
	}
}

func round(v, f float64) float64 { return math.Round(v*f) / f }
