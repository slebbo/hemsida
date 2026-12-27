# Hemsida
The word “Hemsida” is of Swedish 🇸🇪 origins and roughly translates to “welcome to my little nook here on the World Wide Web.”

En jordglob i wireframe. Varje besökare åker runt den, ett varv per dygn, och ritar ett spår.

## Köra

```bash
go build && ./slebboapp
```

Inget byggsteg för frontend. Inställningar i `.env`, se `.env.example`. Med `PUBLIC_DIR=./public` räcker `git pull` för
att ändringar i `public/` ska synas. Tabellerna skapas automatiskt.

slebbo.se kör på servern regnet via Forge: push till `main` bygger om och startar om programmet.

nginx behöver skicka vidare besökarens IP, annars ser alla ut att vara samma besökare:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_read_timeout 1h;
}
```

## Var finns vad

- `public/app.js` – allt i webbläsaren. Kameror, spårbredd och nät justeras överst i filen.
- `public/i18n.js` – alla texter, svenska och engelska.
- `hub.go` – resenärer, fysik och utskick (SSE).
- `path.go` – svängar: var på globen man är.
- `store.go` – MariaDB/MySQL. `geo.go` – IP till plats.

## Gubbar

En webbläsare har en gubbe per IP den varit inne från. Nycklarna ligger i localStorage (`tokens`). Vid sidladdning
väljer servern den som hör till IP:n, om man inte själv valt en annan i menyn uppe till höger (gäller i fliken).

## Tangenter

Mellanslag/W/↑ stig · A/D eller ←/→ sväng · 1–6 eller C byt kamera · dra/scrolla justera kameran · 0 eller dubbelklick återställ · +/- spårbredd

`public/vendor/three-0.188b.min.js` innehåller bara de delar av three.js som används. Behövs fler, bygg om den med
`echo "export { Box3, BufferAttribute, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, LineSegments, LinearSRGBColorSpace, Mesh, PerspectiveCamera, Scene, ShaderMaterial, Sphere, Vector3, WebGLRenderer } from 'three'" | npx esbuild --bundle --minify --format=esm`,
och byt namn på den, eftersom den cachas en vecka. Kusterna beskrivs i `tools/README.md`.
