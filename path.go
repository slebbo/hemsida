package main

import "math"

// Vägen består av bågar ("segs"). Under varje båge är svängen konstant, och då är vägen en
// cirkel på globen: en storcirkel när man åker rakt fram, en liten cirkel när man svänger.
// Var man är går därför att räkna ut exakt ur bågens start och åkt vinkel (th).
//
// Samma räkning finns i public/app.js (poseAt). Ändra på båda ställena.
const (
	turnRate = 15 * math.Pi / 180 // rad/s, ger en svängradie på ~1,8 km
	kappa    = turnRate / omega   // svängd vinkel per åkt vinkel
	minSeg   = 0.05 * omega       // kortaste båge, 50 ms
	maxSegs  = 5000               // bågar per spår i minnet
)

type Seg struct {
	Th            float64
	Turn          int // -1 vänster, 0 rakt fram, 1 höger
	Lat, Lon, Hdg float64
}

type vec [3]float64

func (a vec) mul(k float64) vec { return vec{a[0] * k, a[1] * k, a[2] * k} }
func (a vec) add(b vec) vec     { return vec{a[0] + b[0], a[1] + b[1], a[2] + b[2]} }
func (a vec) dot(b vec) float64 { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2] }
func (a vec) cross(b vec) vec {
	return vec{a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]}
}

// at ger en ny båge som börjar vid th, där s har fört en dit.
func (s Seg) at(th float64, turn int) Seg {
	const rad = math.Pi / 180
	sla, cla := math.Sincos(s.Lat * rad)
	slo, clo := math.Sincos(s.Lon * rad)
	sh, ch := math.Sincos(s.Hdg * rad)
	p := vec{cla * clo, cla * slo, sla} // z mot nordpolen
	f := vec{-sla * clo, -sla * slo, cla}.mul(ch).add(vec{-slo, clo, 0}.mul(sh))

	// Åka framåt och svänga samtidigt är en rotation kring en fast axel.
	axis := f.cross(p).add(p.mul(kappa * float64(s.Turn))).mul(-1)
	w := math.Sqrt(axis.dot(axis))
	axis = axis.mul(1 / w)
	sa, ca := math.Sincos(w * (th - s.Th))
	rot := func(v vec) vec {
		return v.mul(ca).add(axis.cross(v).mul(sa)).add(axis.mul(axis.dot(v) * (1 - ca)))
	}
	p, f = rot(p), rot(f)

	lat, lon := math.Asin(math.Max(-1, math.Min(1, p[2]))), math.Atan2(p[1], p[0])
	slo, clo = math.Sincos(lon)
	east := vec{-slo, clo, 0}
	hdg := math.Atan2(f.dot(east), f.dot(p.cross(east)))
	return Seg{round(th, 1e9), turn, round(lat/rad, 1e9), round(lon/rad, 1e9), round(hdg/rad, 1e9)}
}

func (t *Traveller) start() Seg { return Seg{0, 0, t.Lat, t.Lon, t.Hdg} }

// steer börjar en ny båge där klienten säger att den svängde (th), så att klienten slipper
// rättas i efterhand. Vinkeln får bara avvika lite från serverns.
func (h *Hub) steer(t *Traveller, turn int, th float64) {
	last := t.segs[len(t.segs)-1]
	if turn == last.Turn {
		return
	}
	th = math.Max(math.Min(th, t.Th+omega), t.Th-1.5*omega)
	th = math.Max(round(th, 1e9), last.Th+minSeg)
	if th > t.Th+2*omega {
		return // någon spammar
	}
	s := last.at(th, turn)
	t.segs = append(t.segs, s)
	if len(t.segs) > maxSegs+500 {
		t.segs = append([]Seg(nil), t.segs[500:]...)
	}
	if h.store != nil {
		t.pendingSegs = append(t.pendingSegs, s)
	}
	t.dirty, h.changed = true, true
	h.newSegs = append(h.newSegs, [6]float64{float64(t.ID), s.Th, float64(s.Turn), s.Lat, s.Lon, s.Hdg})
}
