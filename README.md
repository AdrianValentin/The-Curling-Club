# The Curling Club på Cloudflare

Spillet med online kamp, klar til Cloudflares gratisplan. Siden vises fra `public/`, og en Durable Object sender træk mellem spillerne og gemmer kampene i sin egen database. Den sover ikke, og kampene bliver gemt.

## Læg det op uden at installere noget (via GitHub)

1. Opret en gratis konto på cloudflare.com. Gratisplanen kræver ikke kreditkort.
2. Opret et nyt repo på github.com, og upload indholdet af denne mappe (Add file → Upload files). `node_modules` skal ikke med.
3. I Cloudflare: **Workers & Pages → Create → Import a repository**. Vælg repoet, og behold standardindstillingerne (deploy-kommandoen er `npx wrangler deploy`).
4. Når den er færdig, ligger spillet på en adresse, der ender på `workers.dev`.

Nye versioner: erstat `public/index.html` i repoet. Cloudflare lægger den op af sig selv.

## Eller fra din egen computer

Kræver Node.js 18 eller nyere.

```
npm install
npx wrangler login
npx wrangler deploy
```

Prøv det lokalt først med `npx wrangler dev` og åbn http://localhost:8787. Åbn adressen i to browservinduer for at prøve online kamp.

## Eget domæne

Domænet skal styres via Cloudflare (gratis). Tilføj det derefter under Workers → the-curling-club → Settings → Domains & Routes.

## Gratisplanens grænser

Durable Objects på gratisplanen har bl.a. 100.000 forespørgsler om dagen og 5 GB lager. Overskrides en grænse, fejler online kamp resten af døgnet (nulstilles kl. 01 dansk tid). Til en vennegruppe er det rigeligt. Se Cloudflares side om priser for Durable Objects for de præcise tal.

## Godt at vide

- Der er ingen login. Spillere kendes på et tilfældigt id i deres browser, så alle med adressen kan oprette og deltage i kampe.
- Karriere, statistik og indstillinger gemmes i hver spillers egen browser. Under Indstillinger kan man tage en sikkerhedskopi og hente den ind på en anden enhed.
- Åbne kampe, ingen har sluttet sig til, slettes efter 3 timer, færdige kampe efter 7 dage og alle andre efter 30 dage.
