`coast.js` skapar `public/vendor/coast-*.bin` ur Natural Earth (public domain):

```bash
npm i world-atlas@2 topojson-client
node coast.js 10m 0.7 6 ../public/vendor/coast-near.bin   # skala, tolerans i km, kortaste linje i km
node coast.js 50m 4 60 ../public/vendor/coast-far.bin
```

Format: per linje antal punkter, sedan lon/lat i tusendels grader som skillnad mot förra punkten (zigzag-varint).
