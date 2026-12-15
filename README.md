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

## Sprog

Spillet er på engelsk som standard. Øverst til højre på forsiden og under Indstillinger kan man skifte mellem English og Dansk; valget gemmes i browseren, og siden genindlæses i det nye sprog.

Koden er skrevet med danske tekster. Alt, hvad en spiller kan se, går gennem `_t('…')`, som slår den engelske tekst op i `EN_DICT` øverst i `public/index.html` (én tekst pr. linje). Navne på spillere, klubber og sponsorer oversættes ikke.

- Ny tekst i spillet: skriv den på dansk, og kør `npm run i18n -- wrap`. Det pakker nye tekster ind i `_t()` og viser dem, der mangler en engelsk oversættelse i `EN_DICT`.
- `npm test` fejler, hvis en tekst ikke er pakket ind eller mangler engelsk.
- Kode, der genkender et skud på dets navn (fx `/Dobbelt|Double/`), skal kende begge sprog, fordi navnene også gemmes i gamle kampe.
- Beskeder, der allerede er gemt (kamplog, karrierenyheder), står i det sprog, de blev skrevet i.

## Godt at vide

- Login er frivilligt. Uden login kendes spillere på et tilfældigt id i deres browser, og alle med adressen kan oprette og deltage i kampe.
- Med en konto (brugernavn og adgangskode) får man en Elo-rating på leaderboardet. En online kamp tæller, når begge spillere er logget ind og begge bekræfter det resultat, serveren har. Alle starter på 1000 (K = 32).
- Dagens udfordring ligger øverst i hovedmenuen: én opgave om dagen, den samme for alle efter dansk dato, med 3 forsøg, hvor det bedste tæller. Stenene og de små unøjagtigheder i kastene trækkes fra datoen, så alle får samme betingelser. Der er to sværhedsgrader med hver deres 3 forsøg og hver deres liste: normal, hvor styrken vælges med skyderen, og svær, hvor man holder Kast (eller mellemrum) inde og slipper ved den rette styrke. Måleren går fra let til hård på 0,8 sekund og tilbage igen, og styrken regnes ud fra tidspunkterne for tryk og slip, så en langsom telefon giver samme kast. Logger man ind, kommer man på dagens liste. Serveren tæller kun de første 3 forsøg pr. konto og dag, men selve pointene beregnes i browseren, så listen er til venner, ikke til præmier. Dagens lister slettes efter 90 dage.
- Adgangskoden forlader aldrig enheden: browseren kører PBKDF2-SHA256 med 600.000 iterationer, og serveren gemmer kun et saltet HMAC af resultatet. Det holder et login inden for gratisplanens 10 ms CPU. Sessionen ligger i en HttpOnly-cookie i 30 dage. Efter 8 forkerte forsøg på samme brugernavn er der lukket i et kvarter.
- Der er ingen e-mail tilknyttet, så en glemt adgangskode kan ikke nulstilles.
- Karriere, statistik og indstillinger gemmes i hver spillers egen browser. Under Indstillinger kan man tage en sikkerhedskopi og hente den ind på en anden enhed.
- Åbne kampe, ingen har sluttet sig til, slettes efter 3 timer, færdige kampe efter 7 dage og alle andre efter 30 dage.
- Landsholdene (14 herre- og 13 damehold) bygger på World Curlings officielle statistik fra grundspillet ved VM 2026 for herrer (Ogden) og damer (Calgary). Takeout er skudprocenten på spillerens plads, målt mod alle 27 hold på samme plads. Draw vægter også holdets Draw Shot Challenge, og taktik bygger på force efficiency og slutplacering. Fejning er ikke målt offentligt, så den er holdets gennemsnit. Det danske herrehold var ikke med ved VM og bygger på EM 2025 i Lohja, omregnet til VM-skalaen via de 8 nationer, der spillede begge turneringer. Spillernavnene er opdigtede. Udregningen ligger i `tools/natteams.py`.

## Gemte spil på kontoen

Når en spiller er logget ind, følger karriere, turneringer, kampe på pause, statistik, træningsstjerner, vennernes turnering og indstillinger med kontoen. De ligger både i browseren og på serveren, så de overlever en ryddet browser, et nyt apparat og Safaris sletning af data for sider, der ikke er besøgt i en uge. Uden login ligger de kun i browseren, og det står i karrieren og under indstillinger.

- Hver ting gemmes for sig med tidspunktet for ændringen. Den nyeste udgave vinder, så to enheder ender med det seneste af hver.
- Første gang man logger ind i en browser, bruges kontoens udgave, hvis den har en. Browserens egen bliver gemt til side og kan tages i brug under indstillinger, så intet går tabt.
- Logger en anden konto ind i samme browser, blandes den forrige spillers data ikke ind. Har den spiller ændringer, der ikke nåede serveren, gemmes de til den spiller logger ind igen.
- Browseren sender højst én gang hvert 10. sekund og altid, når man skifter fane, lukker eller logger ud. Det, der ikke nåede frem, sendes ved næste besøg.
- Serveren tager kun spillets egne nøgler, højst 240 KB pr. nøgle og 2 MB pr. konto, og kun fra den indloggede konto.
- Sprogvalget (`curl-lang`) følger browseren og ikke kontoen, så det ikke skifter, når man logger ind.

Online-resultater, Elo, venner og dagens udfordring ligger altid på serveren.

## Admin og spilletid

Admin-siden ligger på `/admin`. Den viser konti, aktive spillere pr. dag, hvem der er online lige nu, kampe i gang, ratede resultater, dagens udfordring og spilletid pr. spiltype, også singleplayer (hurtig kamp, turnering, karriere, træning og den daglige udfordring), pr. bruger. Tallene kommer fra serverens egne registreringer.

Sådan slår du den til:

1. Opret din konto i spillet først (Online multiplayer → Log ind / Opret konto). Gør det, før du sætter hemmeligheden, så ingen andre kan nå at tage navnet.
2. I Cloudflare: **Workers & Pages → the-curling-club → Settings → Variables and Secrets → Add**. Vælg typen **Secret**, navnet `ADMIN_USERS` og dit brugernavn som værdi. Flere administratorer skilles med komma. Brug Secret og ikke en almindelig variabel, for almindelige variabler bliver overskrevet, når en ny version lægges op fra GitHub.
3. Log ind i spillet og åbn `/admin`, eller tryk på "Admin" under din konto.

Uden `ADMIN_USERS` er admin slået fra for alle. Lokalt sættes den i filen `.dev.vars` (`ADMIN_USERS=ditnavn`), som ikke kommer med i git.

Spilletid måles i spillet: kun mens et spil er på skærmen, fanen er synlig, og spilleren har rørt spillet inden for de sidste 2 minutter (en sten i bevægelse tæller med). Den sendes hvert minut. Med en konto gemmes den pr. konto, dag og spiltype, og spilleren kan selv se sin tid under kontoen, hvor der også står, at den gemmes. Uden login gemmes kun den samlede tid for alle, ikke hvem. En rapport kan højst lægge den tid til, der er gået siden spillerens forrige, så en side kan ikke puste tallene op. Spilletid slettes efter 400 dage.

Hvor spillerne kommer fra: ved hver sidevisning sender spillet en lille besked til `/api/visit` med den side, spilleren kom fra (eller `?ref=`/`utm_source=` i et delt link, fx `?ref=daily`), browserens sprog og typen af enhed. Workeren tilføjer land, region og by fra Cloudflare (`request.cf`) og overskriver alt, hvad siden selv måtte sende om sted. Der gemmes ingen IP-adresse og ingen cookie: en besøgende genkendes kun inden for samme døgn med en hash af IP og browser og et salt, der skiftes hver dag, så ingen kan følges fra dag til dag. Admin viser de sidste 30 dage pr. land, region, by (kun byer med mindst 3 besøg), kilde, enhed og sprog, med og uden konto, og en konto viser det land, den sidst kom fra. Besøg slettes efter 400 dage. Lokalt kan `DEV_GEO=1` i `.dev.vars` slå headeren `x-test-geo` til i tests; den virker ikke uden.

## Multiplayer v2

Online multiplayer og leaderboard har nu en selvstændig indgang fra hovedmenuen. Opret en kamp og kopiér invitationslinket til en ven. Nye kampe bruger en serverudstedt HttpOnly browseridentitet, atomisk join og validerede, versionerede kampopdateringer. V1-kampe kan ikke sikkert migreres og vises ikke i den nye lobby; de udløber som hidtil. Brug forskellige browserprofiler/enheder til to spillere. For Elo skal begge være logget ind ved oprettelse/join. Fysik og slutpositioner er stadig klientberegnede, så dette er ikke fuldt snydesikkert. Aktive kampe kan ikke slettes; brug opgivelse. `npm test` tester de nye tilstandsregler.

Kampchat: i en online kamp står de seneste beskeder og et skrivefelt i en linje under stillingen (på telefon den seneste besked), og "Hele chatten" viser historikken. Taster i skrivefeltet styrer ikke kastet. Kun deltagere kan sende og hente beskeder. Maks. 280 tegn, fem beskeder pr. 10 sekunder pr. side. Seneste 50 vises, op til 100 gemmes pr. kamp, med oprydning efter 7 dage. Chat kan slås fra lokalt.

Lobbychat: på skærmen Online multiplayer er der en fælles chat. Alle i lobbyen kan læse den, men kun indloggede konti kan skrive, så hver besked står under et kontonavn. Maks. 280 tegn og fem beskeder pr. 20 sekunder pr. konto. De seneste 60 vises, op til 200 gemmes, og alt over 7 dage slettes. Beskeder vises altid som ren tekst. Administratorer (`ADMIN_USERS`) har et × ved hver besked og kan slette den for alle. Chatten kan skjules lokalt.

Rated og casual kampe, private UUID-invitationslinks og Elo-matchmaking (almindelig kamp, fire ender, ±200 Elo). Private kampe er skjult fra den offentlige liste; linket fungerer som adgangsnøgle. Matchmaking vælger nærmeste kompatible åbne kamp, ikke en global optimering. Serveren kontrollerer point, skins og hammer ud fra indsendte slutpositioner; selve fysikken er endnu klientberegnet.

Revanche fra slutskærmen opretter én privat kamp, målrettet samme modstander. Vennelisten er en ensidig favoritliste (ikke gensidige venskabsanmodninger); tilføj en spiller via brugernavn, og udfordr direkte til en privat fire-endes kamp. Profiler og seneste 20 ratede resultater er synlige via leaderboardet.

Hold online: I lobbyen vælger man sit hold, enten et af spillets hold eller sit eget karrierehold. Holdet følger med i ens plads i kampen, så begge enheder spiller med de samme spillere og tal. Serveren kontrollerer det (fire spillere med hele tal fra 1 til 10), og det ligger fast, når kampen er startet. Holdvælgerne viser hver spillers draw, takeout og fejning og holdets kastestyrke, altså gennemsnittet af draw og takeout. Det er de tal, der bestemmer, hvor meget kastene spreder.

Elo med holdhandicap: Et stærkere hold vinder oftere, så en sejr med et stærkere hold giver mindre Elo, og en sejr med et svagere giver mere. Serveren lægger holdenes forskel til i Elo-forventningen: `ELO_PER_POINT × (rød kastestyrke − gul kastestyrke)` Elo-point, flere jo længere kampen er. Tallene kommer fra en simulering med spillets egen AI, fysik og kastespredning: `tools/elo-teams/simulate.mjs` spiller ender mellem to kastestyrker, og `tools/elo-teams/analyse.mjs` regner endefordelingerne om til chancen for at vinde en hel kamp og videre til Elo. Simuleringen fejer ikke, og AI'en vælger altid ens, så den viser holdets effekt for spillere, der rammer deres valg præcist. Hver rated kamp gemmer begge holds kastestyrke, kampens længde og handicappet, så tallene kan efterprøves på rigtige kampe. En test tjekker, at tabellen i koden passer med de gemte målinger.

Offentlige igangværende kampe kan følges som skrivebeskyttet tilskuer. Banen og stillingen opdateres efter hvert afsluttet kast; liveanimation og kampchat er ikke tilgængelige for tilskuere. Månedlige sæsonranglister rangeres efter netto Elo-ændring (UTC); den samlede Elo nulstilles ikke. Divisioner: Bronze <1000, Sølv 1000–1199, Guld 1200–1399, Platin 1400–1599, Diamant ≥1600.
