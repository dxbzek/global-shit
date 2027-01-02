# World Pulse

World news on a live globe. Stories appear in the feed, and on the map where
they happened, as they are published. Open any country to see who runs it,
whether it is at war, what it is a member of and what is being reported there
now.

Every item on screen carries its source, a link and a timestamp. Nothing is
written from memory, and anything a source does not provide reads **No data**.

---

## Contents

- [What it does](#what-it-does)
- [Quick start](#quick-start)
- [Deploying to Cloudflare](#deploying-to-cloudflare)
- [Keys](#keys)
- [How accuracy works](#how-accuracy-works)
- [Alerts](#alerts)
- [How good news is labelled](#how-good-news-is-labelled)
- [Data sources](#data-sources)
- [Testing](#testing)
- [Architecture](#architecture)
- [Known limits](#known-limits)

---

## What it does

- **Live.** One Durable Object asks the sources around the clock and pushes
  each new story to every open page over a WebSocket. While somebody is
  looking, the wires are asked once a minute, the main outlets every three to
  five and national papers every fifteen to thirty. No news is polled or reloaded.
- **Latest.** A readable feed that updates in place, with each outlet's own
  photo. It opens on what the most separately owned outlets are carrying, with
  a place kept for good news, then the newest. If you scroll down, arrivals wait behind a "3 new
  stories" button rather than moving the page under you, and a line marks where
  you left off last time.
- **What people are discussing.** Under the top stories, the four articles with the
  most comments in the World News community of Lemmy, an open forum. Each leads to
  its discussion. It is talk and says so: nothing in it counts towards a story, a
  score or a country's status.
- **Globe.** New stories ring out from their country with the headline beside
  it, small ones taking turns, whatever they are about. Countries are coloured by conflict status, dots show where the news is,
  rings show today's earthquakes, and the shadow is where it is night, with its
  city lights. Each layer can be turned off.
- **News by city.** Come closer and a dot stands on each city a story of the past
  week happened in, larger where there were more. Point at one for its newest
  headline; open it for that city's news alone, with a way back to the whole
  country. A headline in the list that names a city leads there too. A story that
  names none stays on its country. See [Which city](#which-city).
- **Street names.** Closer still, each street has its name along it: the great roads
  from about 10 km up, every street from about 2 km. In English or in Latin letters
  where OpenStreetMap has that, and else as the street's own signs have it. The
  switch for names in the map layers hides them.
- **Storms and large fires.** Every tropical storm there is, by name, with how hard
  it blows, where it is going and the way it has come. A flame on every large fire
  satellites see from space, larger for a stronger one: point at it for where it is
  and when it was last seen, open it for the rest. From afar only the strongest are
  shown. Both are there without the weather. See [Which fires](#which-fires).
- **Weather.** The cloud button lays rain and cloud over the globe as satellites
  saw them about half an hour ago. A slider goes back through the last 24 hours and
  on through a forecast for the next three days, or it plays: storms move, and night
  falls where it had or will. The part that is forecast is a broken line. A score
  from 0 to 100 says how far to trust the part in view, and why. See
  [the weather's score](#the-weathers-score).
- **Controls.** Drag and the ground stays under your finger; let go while moving
  and it glides. The wheel and a pinch zoom towards what you point at, and
  opening a country flies there. Any of it can be caught mid-way.
- **Round the world, for what you choose.** The control under the globe goes from
  country to country and the globe turns to each: those with the most news, those
  with good news, those at war, in conflict or in tension, gravest first, or
  those with the most on any other topic. It remembers the choice. `n` and `p` do
  the same from the keyboard.
- **Countries.** Every country in one list, by news, by status or by name. Star
  the ones you care about to pin them and filter the feed to them.
- **Alerts.** "Alert me" sends big news from the countries you watch to your phone
  or computer, even while World Pulse is closed. See [Alerts](#alerts).
- **Country panel.** The latest news, all of it or by topic, head of state and of
  government, memberships, and lines on the globe to co-members and any opposing
  party. A war, a conflict or a tension comes first, with the rule that produced
  it. Where none is confirmed, that is said further down.
- **Accuracy score.** Every story gets a 0 to 100 score from five named
  components, shown with the score so it can be checked.
- **Search.** Countries, 13,800 cities and towns, and words in headlines. It
  answers on every letter, forgives a slip (`uktraine`) and knows short and older
  names (`uk`, `bombay`). A city opens where it is, with its own news.
- **Filters.** Category, status, region, source type, time range,
  minimum score, confirmed only, and words in the headline. They combine, each
  can be removed on its own, and all are in the URL, so any view can be shared.
  A source type with nothing in the time range is not offered until it has.
- **Sharing.** The button beside a country's name, or above the news, opens the
  phone's own share sheet; on a computer it copies the link. In a chat or a post
  the link shows a picture of the country on the globe, and the story from there
  that most outlets carry, with who reported it and when. See [Links](#links).
- **Room for the globe.** The buttons on its edges hide the column beside them,
  and the one under the zoom hides both. It is remembered. Opening a country brings
  the right one back until the country is closed.
- **On a phone** the panels become one sheet you drag over the globe. The globe
  keeps to what is above the bar below it, and above the weather when that is on,
  so all of it is in view.

Keys: `/` search, `Esc` close, `c` clear filters, arrows move the globe, `+` `-`
zoom, `r` whole globe, `f` only the globe, `w` weather, `[` `]` hide the left and right
columns, `n` `p` next and previous country, `1` to `7` categories,
`?` for this list.

## Quick start

```bash
npm install
```

To see it working with no network and no keys, build it once and run it against
sample news. Every headline then ends in "(sample)":

```bash
npm run build && npm run dev:offline
```

To run it against the real sources, use two terminals and open the Vite URL:

```bash
npx wrangler dev
```

```bash
npm run dev
```

The first request starts the loop and the feed fills within a few seconds.
`npm run verify-sources` asks every upstream directly and prints a pass or fail
with a live sample from each, which is the place to look if one has changed.

### If upstream fetches fail locally

`workerd` resolves DNS itself and ignores `HTTPS_PROXY`. Behind a proxy or in a
sandboxed container every upstream fetch fails with a DNS error even though the
same request works from Node. Run the relay and point the worker at it:

```bash
node scripts/dev-fetch-bridge.mjs
```

```bash
echo 'FETCH_BRIDGE=http://127.0.0.1:8788' >> .dev.vars
```

The bridge is development-only. `wrangler.toml` does not define `FETCH_BRIDGE`,
so it is never set in production.

---

## Deploying to Cloudflare

It runs on the free plan, and needs no database or namespace created first: the
Durable Object is created by the deploy.

**1. Log in.**

```bash
npx wrangler login
```

**2. Build and deploy.**

```bash
npm run deploy
```

**3. Add your keys**, if you have them. The app works without any; see
[Keys](#keys) for what each one adds.

```bash
npx wrangler secret put UCDP_API_TOKEN
```

**4. Check it.**

```bash
curl https://world-pulse.<your-subdomain>.workers.dev/api/health
```

`/api/health` lists every source with its last success, any that are failing
and why, when the sources were last checked and when they will be next. It says
which keys are configured without revealing them.

### Cost

The loop works harder when somebody is looking: a sweep every 20 seconds while
a page is open, every minute for half an hour after or while any device has
alerts on, and every five minutes when nobody is waiting. Most sweeps are answered with "not modified" and write
nothing. Readers' sockets hibernate between pushes, so a page left open costs
almost nothing.

A page open all day is estimated to use about a third of the free plan's
100,000 daily row writes. If you go past a free limit Cloudflare stops the
object until midnight UTC rather than charging you.

The weather has an object of its own. It reads one satellite file of about 6 MB
for each new picture, which takes it two to four seconds: every half hour when
nobody is looking and up to every ten minutes when somebody is. A day of
pictures is about 45 MB of the free plan's 5 GB. A reader who plays the whole
day downloads about 10 MB.

The forecast comes four times a day, as some 65 files of about 0.75 MB. They are read
one at a time and take 0.3 seconds each. One forecast is about 12 MB once
drawn, and playing all of it downloads about 7 MB.

Opening the page itself is one request to the worker, which is what gives a link its
own preview. The files it then loads, pictures included, are not.

There is no cron trigger. Each object wakes itself with an alarm, and a request
restarts it if it ever stops.

### Deploying on push

Cloudflare can build and deploy this repository itself: in the dashboard, open
the worker, then Settings, Builds, and connect the repository. The build
command is `npm run build` and the deploy command is `npx wrangler deploy`.
Every push to the branch chosen there goes live.

## Keys

All keys live on the server. None is ever sent to the browser. See
`.env.example` for the full list.

| Key | Needed for | Cost | Without it |
|---|---|---|---|
| `ACLED_API_KEY`, `ACLED_EMAIL` | Optional second conflict dataset | Free | Nothing; UCDP and the two-outlet rule are used |
| `CESIUM_ION_TOKEN` | Cesium World Imagery and terrain | Free tier | Esri World Imagery is used, which needs no key |
| `GOOGLE_MAPS_API_KEY` | Google Photorealistic 3D Tiles | **Paid, billed per request** | Esri World Imagery is used |

Locally, put them in `.dev.vars`. In production use `npx wrangler secret put`.

### Swapping the globe imagery

The default is Esri World Imagery — free satellite, no key. Setting
`CESIUM_ION_TOKEN` or `GOOGLE_MAPS_API_KEY` switches the globe over without a
code change; `/api/meta` tells the front end which sources are available.
Adding another provider means one more case in `setImagery()` in
`web/src/globe.ts`.

---

## Design

The reference is print news, not a dashboard.

**Colour is rationed.** The only chroma in the interface is conflict status
and one ink red, and that red *is* the war red: a single meaning, used once.
Interface emphasis is carried by inversion instead — a black-on-paper block,
the way a printed tag works — so nothing competes with the globe.

That rule is easy to state and easy to break. The first pass broke it twice:
every accuracy meter filled red, so "Ownership known 20/20" read as an alarm
rather than a good score, and every source link was red, which put the colour
beside every fact on the page. Both are now ink. Red is left for war, for the
dot that says the page is live, and for something having failed.

**Two faces, dividing content from data.** Source Serif sets anything
editorial — headlines, country names, conflict names. Archivo sets anything
measured — counts, scores, labels, prices, times. A reader can tell reporting
from measurement without reading either.

**New is black on paper.** The same inversion marks what just arrived: the tag
in the feed, the headline on the globe, the line where you left off.

**No blur, no shadow, no radius.** Frosted panels with rounded corners are the
strongest single tell of a generated interface, and print has none of it.
Panels are flat opaque sheets separated by hairline rules; depth comes from
contrast and spacing.

**Status tones are print inks**, deliberately desaturated. On a true-black
field a saturated fill reads as a glowing overlay rather than as ink on paper.

## How accuracy works

Accuracy is treated as the product requirement, not a feature. Three rules
govern everything on screen.

### 1. Country status needs a named source

A country is marked at war or in conflict only when:

- **UCDP records enough deaths**: 1,000 in a year in one conflict is a war and 25
  is a conflict, where it is fought and for each government on a side of it. Gangs
  and attacks on civilians are tension below 1,000. One with nobody killed in the
  last three months on record does not count, or
- **two or more independently owned news outlets** reported fighting there in
  the last 7 days, in more than one story. One incident is **tension**, unless
  six or more owners report it, and so are street clashes however often they
  are reported.

Each report is judged by its own headline. It counts only when that headline
describes fighting, and for the country it places the fighting in. Deaths alone
are not fighting: "killed in" and "death toll" once marked Peru as a conflict
zone for a landslide and South Africa for bus crashes, so now something
military has to have caused them. Threats, history, trials and figures of
speech do not count either, and a trade truce is no truce. Nor does what invades
without an army: record numbers of fire ants, and a village's wartime history, once
marked Japan. Ships hit off a coast
make **tension** at most: Romania and Oman were in a conflict for theirs.

A headline about a war also names countries that are not in it, so where the
fighting is comes from how the sentence is built (`worker/lib/where.ts`):
"Canada says Russian drone strike damaged diplomatic accommodation in Kyiv" is
about Ukraine, and somebody condemning an attack is not under attack.

**"At war"** takes six owners and eight reports, and three owners whose
headlines call it a war. Counting alone would only say how much of the world's
press was watching.

**Tension without fighting** takes two owners reporting friction with another
country: a standoff, new sanctions, an expelled ambassador, a military operation
that is only threatened. Friction that is
easing does not count ("UK lifts sanctions"), nor does a stock market said to be
moved by it, nor a dispute inside one country.

The panel always states which of the two produced the status, and lists the
dataset rows or the outlets behind it. A country with neither reads **No confirmed
conflict**.

**"At peace" requires positive evidence.** It is shown only when a global
conflict dataset was loaded and does not list that country, so its absence is
itself a statement. Without a dataset, a quiet country reads **No confirmed
conflict**, never "At peace" — an absence of reporting is not evidence of peace.
The key beside the globe leaves out a status that no country has.

### 2. Confirmation means independent ownership

Stories from many outlets are grouped into one item by headline similarity:
the share of telling words two headlines have in common, with rare words
("Ebola") counting for more than common ones ("minister"), and different words
for one thing ("truce", "ceasefire") counting as the same. The first lines of
each report count for or against: they join "Inside Trump's $25m deal" to
"Trump sells Red Cross headquarters", and keep apart two events that happen to
be worded alike. Headlines set in different countries, or from one owner, have
to be closer still, because a wrong grouping would claim a confirmation that
does not exist. So do two groups that already have several reports each.

Once a group is made, any report that has little to do with the rest is taken
out again, and the group goes by the headline that is most like all of them.

A story is **confirmed** when two or more *independently owned* text-news
outlets carried it. Outlets whose owner is not known count as one between them,
because a search for a story returns the same agency copy from many small sites.
Outlets under the same owner cannot confirm each other, and neither can outlets that
print the very same headline: that is one agency's text in several papers. They are
put together in one story, and count as one.

**A video is never confirmation.** TV and press conferences are labelled as
such, and a story that only they carried is capped at a score of 20.

### 3. The score is auditable

Every story carries a 0–100 score built from five components, each returned
with the total and shown in the UI:

| Component | Max | What it measures |
|---|---|---|
| Independent outlets | 40 | Distinct ownership groups carrying the story |
| Ownership known | 20 | How many of the reports come from an outlet whose owner is known |
| Conflict dataset | 15 | A named dataset corroborates the country and subject |
| Freshness | 15 | Age of the newest report, decaying over 48h |
| Placed and classified | 10 | Whether it resolved to a country and a category |

The **band** is then gated on corroboration, not on points:

- **Verified** — 4+ independent owners, 70+
- **Corroborated** — 2+ independent owners, 50+
- **Reported** — one outlet, or owners that could not be established
- **Unconfirmed** — on video only

The gate matters. Without it a single-source story reaches 55 on freshness and
attribution alone and gets labelled "Corroborated", which is a claim the word
must not make. Freshness is not corroboration.

### The weather's score

The rain on the globe is an estimate, and it is wrong in places. So each new
picture is checked against what the world's airports, about 5,000 of them,
reported within 20 minutes of it, and the result is on the bar beside the time:

| Component | Max | What it measures |
|---|---|---|
| Checked against airports | 50 | The share of airports with rain or snow that have it on the map, plus the share of dry ones that are dry on it, less one |
| How fresh it is | 20 | In full up to 20 minutes old, and nothing from four hours |
| Seen from above | 15 | How much of the area satellites see from well above |
| Measured or estimated | 15 | 5 for satellites. Gauges and radar would get all of it |

**Good** is 70 and up, **Fair** 45 and up, **Low** below that.

- The first part is counted that way because most airports are dry at any moment.
  A map with no rain on it at all would agree with four in five of them. Counted
  like this a blank map gets nothing, and so does one with rain everywhere.
- It is for the part of the world in view, or the whole of it from far off. Where
  few airports are near, as at sea, how the map does worldwide counts for half.
- Worldwide it comes to about 60. When it was built the map had 70% of the rain
  that airports reported, 20% of the snow and 90% of the dry places. Snow is
  often missed, since a satellite tells rain by how cold the top of a cloud is.
- Beyond about 60 degrees north and south, satellites look along the ground. NOAA
  gives a figure there too, and marks it. Held against airports it found one in
  six, so that rain is left out rather than drawn.
- Cloud is seen and not estimated, so it is not scored. It is measured against the
  ground round about, or a frozen Siberia would show as one great cloud.
- Pictures from before the server first looked have no airport reports to be
  checked against. They say so, and count at half.

#### The score of the forecast

What has not happened yet cannot be checked, so a forecast is judged by how the last
ones came true. Every three hours, forecasts made about 6, 24, 48 and 72 hours before
are held against the same airports in the same way:

| Component | Max | What it measures |
|---|---|---|
| How past ones came true | 50 | As above, for those made about as long before |
| How near it is | 20 | In full for this hour, and nothing from four days |
| Whole world covered | 15 | In full, as a model works out every place |
| Measured or worked out | 15 | Nothing. Nobody can measure what has not happened |

- On the day it was built, forecasts made a day before had 55% of the rain airports
  reported, 28% of the snow and 96% of the dry places, and those made three days
  before 42%, 23% and 95%. By that measure a forecast for tomorrow does better than
  what satellites say of now, as it knows of snow and light rain that they miss.
- Its grid is 28 km wide, so a single shower can be in the wrong place or not there.
  In the tropics it has more light rain than satellites do.

`shared/weather.ts` has the rules, and `npm run test:weather` checks them.

### Which fires

Satellites report some sixty thousand glowing spots a day, each 375 metres across.
Most are fields and grass that burn for an afternoon, and some are no fire at all. A
flame on the globe stands for what is left after this:

- Spots that touch, or nearly, are one fire. Its strength is the heat of all of them
  together, as one satellite saw it on one pass.
- Where something other than a fire glowed for three days or more in 2025, it is left
  out: gas flares, steelworks, rigs. So is the ground round every volcano that did.
  NASA says which those were, a year at a time, and `scripts/build-heat.mjs` makes the
  list.
- It has to give off 300 megawatts and to have been seen again at least six hours
  after it was first seen. Grass lit in the afternoon is out by night. One of 1,000
  megawatts is shown from the first.
- Not seen for fifteen hours, it is gone: both satellites have passed since. It may
  also be under cloud.
- An American one that was lit on purpose, by the agencies' own list, is left out, and
  one that has a name goes by it.
- There are never more than the 150 strongest.

What they cannot tell is what lit it. In the dry season much of what burns in Africa
and South America is set to clear land, and some of that is large and lasts. The card
of each fire says so. News of them is a day ahead of this at times: satellites pass
about every twelve hours, and what they saw takes some three more to arrive.

`worker/lib/fires.ts` has the rules, and `npm run test:fires` checks them.

### Leaders

Heads of state and government come from Wikidata. Statements with an end date are
left out, and so is anybody who has died: many who left long ago are recorded
without a last day, and going by that alone Luxembourg had eighteen heads of
government. Of the rest the one Wikidata marks as the present holder counts, and
where it marks nobody, whoever came last. The **role is taken
from the property used** (P35 head of state, P6 head of government) rather than
from the country's designated-office property (P1906/P1313). Those two can
disagree — for Iran, P1906 reads "President of Iran" while the head-of-state
statement names the Supreme Leader — and the property cannot mismatch.

Wikidata still has the person before where nobody has put in a change, and now and
then a prank. So the leaders are held against the directory below, and **the newer
of the two is believed**: the directory about anybody who would have been in office
on the day its list is from, and Wikidata about whoever came after. The row names
the source it is from.

### Government

Below its leaders a country's page has the other members of its government:
deputies, ministers, and whom the directory counts with them, such as the governor of
the central bank. It does not have members of parliament.

- **The list is the CIA's.** [World Leaders](https://www.cia.gov/resources/world-leaders/)
  is its directory of the governments of other countries. It is in the public domain,
  has every post, and says of each country what day its list is from. Some are from
  this month, and some are years old.
- **Wikidata says what has changed since.** It has most changes within days but not
  every post, so it only ever takes somebody off the list or puts their successor
  there. It adds no posts.
- **A list from before the present head of government is not shown**, as it is another
  government's. Then the page has only those Wikidata says took office since, and
  says that this may not be everybody.
- **The United States is not in the directory**, being the one country that is not
  foreign to it. Its cabinet is by Wikidata alone.

The page gives the day of the list and how many changes came after it, and a list of
more than ten months is said to be old. `worker/lib/government.ts` has the rules, and
`npm run test:government` checks them.

### Alliances

The app does **not** claim two countries are allies; nothing in the sources
supports that. What it shows, and cites, is **shared membership** of a
multilateral body, using the most specific body both belong to — sharing a
12-member organisation is informative where sharing the UN is not. The body is
named next to every line drawn on the globe.

Organisations are discovered from Wikidata at runtime, not hardcoded. An
earlier version carried a hand-written QID map and was wrong: it labelled the
World Trade Organization as the African Union and the OPCW as a defence pact,
handing Ukraine a membership of the African Union. Reading the organisation,
its label and its short name straight from the source removed that whole class
of error.

Opposing parties come only from a conflict dataset naming both sides. They are
never inferred from reporting.

### Which city

A dot on a city says that it happened there, so a city's name is not enough.
"Moscow says", "Lincoln Center", "the Paris Agreement" and "Manchester United"
are not news from any of them. `worker/lib/city.ts` puts a story on a city when

- its headline places something there: "in", "near" or "outside" it, "hits" it,
  "the port of" it, its airport, its mayor;
- or its headline begins with a city of 100,000 people or more where no government sits;
- or, where the headline names no city, its summary places something there, and not
  in another country than the headline does.

It is left on the country when the name is also a region's, when several cities
are listed, when a caption dates it to another year, when a club is meant, and when
two towns share the name and nothing says which: "Springfield" is nowhere,
"Springfield, Illinois" is. The city has to be in a country the story was already
matched to. Where reports of one story differ, most of them decide.

That is about one story in eight. The rest name no city or do not say that it
happened there. Of 60 placed stories read by hand, three or four were really
about somewhere else, most often because a summary mentions where a person lives
or where an older deal was signed.

There are 46,571 towns to choose from, the same that are named on the map, from
GeoNames, under the names English newspapers use (`scripts/city-names.mjs`).

### Translated reports

Reports in Arabic, and from small countries whose papers write in Catalan,
Dutch, French, German, Italian, Portuguese, Slovene, Spanish or Swedish, are put
into English by a language model running on Cloudflare
(`worker/lib/translate.ts`), and three things keep that honest:

- **It is always said.** The story is marked "Translated", its evidence shows
  the headline the outlet wrote and in which language, and its link goes to that
  report.
- **It is checked.** An answer that lost or changed a figure of two or more
  digits, is still partly in the first language, or is far too short or long is
  asked for once more and then left out. Many of these languages write 1.500 and
  3,2 for 1,500 and 3.2, and the check knows which. Forty dead must not become fourteen. A mistake in the
  words themselves can still get through, which is why the original is there.
- **It comes second.** Where an outlet reported the same thing in English, the
  story goes by that outlet's own words.

The model was chosen by reading what several made of the same real headlines.
Cloudflare's dedicated translator (`m2m100`) turned "Sanders pledges to act"
into "Sanders refuses to act", so it was not used. Each question to the model is
about one language and names it. Papiamento was tried and could not be trusted,
so Aruba and Curaçao are read in Dutch.

Sport, celebrity and opinion pieces are recognised by the section the outlet
filed them in and are not translated at all.

### Prices

Daily spot prices from the EIA, an official statistical agency, read from the
open copies [DataHub](https://datahub.io/core/oil-prices) refreshes from it every
day. No key is needed. These are **published spot prices, not live futures**:
the EIA releases them in weekly batches, on Wednesdays, so the newest is one to
eight days old and nothing can make it newer. The market bar and the country
page both show the date each figure is for, and the bar says that they are
official and weekly. Fresher prices come from exchanges, which charge for
showing them to the public: see
[what was tested](#sources-tested-and-rejected).

The app shows **no country-level retail fuel prices**. No free source for them
was verified, so rather than present an international benchmark as a local pump
price, the panel says so.

---

## Alerts

An alert goes out when two separately owned outlets report the same story from a
country you watch, whatever it is about. War and disaster once had a lower bar
than the rest, and two thirds of all alerts were about them. It goes by the
country a story is mainly about. Each story is told once, a story that took more
than twelve hours to spread is not told at all, and a device gets 20 a day at
most. On an ordinary day that is about four for Ukraine, thirteen for the United
States and one or two for most countries.

**On an iPhone or iPad** the site has to be on the Home Screen first: tap Share,
then "Add to Home Screen", and open it from there. That is Apple's rule, from iOS
16.4. The app on the Home Screen keeps its own list of countries. Android and
computers need nothing first.

**What is kept.** The address the browser was given for alerts and the countries
it watches, and nothing about who you are. Turning alerts off deletes both, and so does
a push service that says the address is gone. Messages are encrypted for the
device, so the push service that carries them cannot read them.

**Nothing to set up.** The hub makes its own signing key the first time it is
asked, keeps it in its own storage and never sends it anywhere. Push services
charge nothing. At most 2,000 devices are kept.

## How good news is labelled

Good news is the narrowest rule in the app, because a loose one produces grim
results. An item is labelled good news only when **all three** hold:

1. Its **headline** contains a term from a list of concrete positive outcomes:
   `cure`, `rescued`, `eradicated`, `exonerated`, `scholarship`, and similar.
   Hopeful adjectives alone never qualify, and neither does the summary.
2. Neither the headline nor the summary contains a term naming harm: `killed`,
   `massacre`, `attack`, `raid`, `crisis`, `convicted`, and similar.
3. It is not also filed under war or disasters.

What **ends** something bad is judged by its headline alone: a peace deal signed,
hostages freed, a country free of Ebola, crime falling. Such a report has to name
what ended, so it could never pass 2 and 3. The headline must not name a new harm
or speak of the end as hoped for: "ceasefire begins as both sides warn" is not
good news, and neither is "ready to extend ceasefire".

What somebody **achieved** is judged by its headline alone too: a world record, a
first, a title or a medal won, a prize, a discovery, a launch that worked, a
100th birthday. Its summary may well mention an injury or a rival's defeat. The
headline must say that it happened: "eyes world record", "one step closer to"
and "could" do not count, and neither does a record that is only a number, such
as record cocaine seizures, or a weapon that passed its test.

Without these, "aid reaches survivors of the massacre" files as good news, and
so did a real headline about military raids whose summary mentioned "released
prisoners". That one and others like it are kept in `scripts/labels-test.mjs`.

Both lists are in `worker/lib/categorize.ts`.

---

## Data sources

Every source below was tested live. `npm run verify-sources` re-runs those
tests and prints a sample from each.

**News (RSS)** — about 420 outlets in more than 190 countries and territories,
nearly all of them separately owned. The list is `worker/lib/outlets.ts`, in
seven parts:

- **The main ones**, asked every three minutes. BBC News, Al Jazeera, The
  Guardian, NPR, Deutsche Welle, France 24, UN News and South China Morning Post
  through several section feeds each, and about twenty more through one.
- **Papers of record and regional papers**, asked every five minutes: Asharq
  Al-Awsat, The National, Gulf News, Khaleej Times, Al-Monitor, Haaretz, The
  Washington Post, The Wall Street Journal, Bloomberg, the Financial Times, El
  País, NDTV, The Straits Times, Africanews and others.
- **National papers**, asked every fifteen minutes: Gulf Times, Kuwait Times,
  Saudi Gazette, Times of Oman, News of Bahrain, Jordan News, Naharnet, Iraqi
  News, and the same for Africa, Asia, Europe and Latin America.
- **More of them**, asked every half hour, so that no part of a continent is told
  of only when something terrible happens there: Prothom Alo, Tatoli, Nepali
  Times, Myanmar Now, 24.kg, LSM, Tirana Times, Nyasa Times, SOS Médias Burundi,
  Samoa Global News, the Marshall Islands Journal, St. Lucia Times, Kaieteur News
  and about 140 others.
- **What was achieved**, asked every half hour: Good News Network, NASA, ESA,
  Phys.org, New Scientist, Mongabay and Archaeology Magazine among others, and
  sport from BBC Sport, ESPN, Sky Sports, ESPNcricinfo, SwimSwam and more. Of
  sport, only what counts as [good news](#how-good-news-is-labelled) is kept.
- **The Arab press in Arabic**, translated: Al Jazeera, Sky News Arabia, Asharq
  News, An-Nahar, Al-Quds Al-Arabi, Arabi21 and the Arabic services of the BBC, CNN, France 24, Deutsche Welle, Euronews, Anadolu and UN
  News; Okaz, Sabq, 24.ae, Attaqa, SANA, Enab Baladi, Yemen Monitor, Sudan
  Tribune, Hespress, Echorouk and Mosaïque FM. The biggest are asked every two
  minutes. An Arabic edition has the same owner as its English one, so the two
  never confirm each other.
- **The papers of small places**, asked every half hour: Åland, Andorra, Angola,
  Anguilla, Barbados, Cape Verde, the Comoros, Congo-Brazzaville, Curaçao,
  Eswatini, Gabon, Guernsey, Ivory Coast, Jersey, the Isle of
  Man, Liechtenstein, Madagascar, Micronesia, Montserrat, both halves of Saint
  Martin, Saint Pierre and Miquelon, San Marino, São Tomé, Slovenia, the US Virgin
  Islands, Wallis and Futuna, Western Sahara and others. Where there is no paper,
  the government's own news page is read: St Helena, Ascension, South Georgia.
  For a few with neither, it is what others file about them: Islands Business and
  the Guardian on Tuvalu, Kiribati and Nauru, the Guardian on Norfolk Island, the
  Chagos, Western Sahara and Antarctica with its islands, and the French Polar
  Institute on the French Southern Lands. Those are asked once an hour.

All but the main ones run a good deal of sport, celebrity and local news, so only what is
about one of the app's subjects is kept, and from national papers only what also
names a country. What matters for the two-owner rule is distinct owners, not
feeds.

A paper seldom names the country its readers live in: "PM launches textbook
scheme". From papers marked `home`, which cover little else, a report that names
no country is placed in the paper's own, and the story says that this is why. It
shows on that country's page and in a search, not in everybody's list, and it is
never evidence of a conflict.

The paper of a very small place is kept whatever it writes about, except sport,
opinion, notices and other countries' news. A bridge that reopens on the Isle of
Man is news there and nowhere else, so that is where it is shown. The country
list counts it apart ("14 local"), because two papers in San Marino write more in
a day than the world does about most countries.

A place that is hardly in the news keeps its last few reports from the past
year. Its page lists them under "Before this week", each with its whole date.
They are never counted, mapped or sent as alerts.

**News (API)** — GDELT DOC 2.0, which widens coverage to hundreds of outlets.
Best-effort: GDELT rate-limits hard and reports some errors as plain text with
HTTP 200, so a failure degrades coverage and is reported in `/api/health`
rather than breaking a refresh.
It adds what it has found every fifteen minutes, so it is asked that often, about
one of five subjects each time. While it refuses, it is left alone for half an
hour, then one, then two.
GDELT gives the time it found a report, not when it was published, so what it
finds never counts towards a country "rising".
Once an hour it is also asked, by name, about places with no paper to read:
Pitcairn, Saint-Barthélemy, Norfolk Island, Tuvalu and a few more. If
the outlet's own feed lists the same article, that copy takes over, with its
own time, summary and picture.

**TV and press conferences** — YouTube channel feeds for BBC News, Al Jazeera
English, DW News, the United Nations and the White House. Titles and links
only; no transcripts and no claims are taken from video.

**Leaders and memberships** — Wikidata SPARQL. The two leader queries are run
separately: combined they take ~40s and risk Wikidata's 60s timeout, while each
half returns in 3–9s.

**Governments** — the CIA's [World Leaders](https://www.cia.gov/resources/world-leaders/),
a page for each country, and Wikidata for the changes since. The directory's
robots.txt asks for ten seconds between two pages. The hub keeps to that, asks for one
country every minute and a half at most, and comes back to each after a day and a half.

**Conflicts** — the [Uppsala Conflict Data Program](https://ucdp.uu.se/downloads/)'s
Candidate Events Dataset, CC BY 4.0 (Hegre, Croicu, Eck and Högbladh 2020). Its API
wants a token; the files on its download page, with the same events, do not. The
hub looks at that page twice a day and reads the files when there is a new one, about
monthly. It keeps twelve months of totals, since UCDP takes the older files down. Events
in Gaza and the West Bank are filed under Israel there, and under Palestine here.
`npm run test:conflicts` checks the reading. The graver of this and the news holds,
because the files are one to two months behind.

**Translation** — [Workers AI](https://developers.cloudflare.com/workers-ai/),
Cloudflare's own, through the `AI` binding in `wrangler.toml`. It needs no key.
Every account has 10,000 neurons a day free; the app stops at 8,000 and goes on
the next day (UTC), which is roughly 3,400 reports. Remove the binding and
reports in other languages are left out while everything else works.

**Prices** — the EIA's daily spot series, through DataHub's public-domain copies:
[oil](https://datahub.io/core/oil-prices) and
[natural gas](https://datahub.io/core/natural-gas).

**Earthquakes** — USGS, magnitude 4.5 and up over the last day.

**Fires** — the spots two weather satellites, NOAA-20 and NOAA-21, saw glowing in the
last 24 hours, from [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/active_fire/),
looked at every half hour; and the names of American ones from [NASA
EONET](https://eonet.gsfc.nasa.gov/). We acknowledge the use of data from NASA's Fire
Information for Resource Management System (FIRMS), part of NASA's Earth Observing
System Data and Information System (EOSDIS). What becomes of them is under
[Which fires](#which-fires).

**Discussions** — the public feed of [World News on
Lemmy.World](https://lemmy.world/c/world), read every fifteen minutes; its
`robots.txt` asks for a minute between requests. Shown are the most commented on of
its fifty newest posts, which go back most of two days: those that link to an article
and have at least five comments, several on one event as the liveliest of them. Who posted is not kept. A post that is taken down there
is gone here with the next reading, and if the forum cannot be read for two hours
the section goes until it can.

**Map** — OpenStreetMap's borders and coasts, shipped with the app, over Esri
World Imagery, down to 800 m above the ground. If the satellite tiles cannot
load, the map underneath still shows. Borders come in four levels of detail; the
finest, kept to within 12 m of OpenStreetMap's, is cut into squares of ten
degrees and only the ones in view are loaded. Towns of 5,000 people and up, with
where they are and how many live there, are from
[GeoNames](https://www.geonames.org/) (CC BY 4.0).

- The borders are those of April 2022. `scripts/build-shapes.mjs` and
  `scripts/build-borders.mjs` make the files and say where to get the sources,
  which are too big to install with everything else.
- Against Wikidata, which is independent of it: the points where three countries
  meet are a median 256 m from where Wikidata has them (173 points).
- Where two countries list the same ground, the smaller has it, with the
  exceptions in `scripts/country-codes.mjs`. So Crimea is Ukraine's, Western
  Sahara is apart from Morocco, and East Jerusalem is Palestine's. A line two
  countries disagree on is dashed. Ground neither lists, such as the Ilemi
  Triangle, is nobody's.
- `npm run test:map` holds the result against Wikidata.

**Streets** — OpenStreetMap's, from [OpenFreeMap](https://openfreemap.org/), which
serves the whole world's map to any website, free, with no key and no limit, in
[OpenMapTiles](https://www.openmaptiles.org/)' layout. It promises nothing in
return: if it is down, the globe is as it was without them.

- The page fetches the squares in view itself, 100 to 500 KB each, once it is close
  and has stopped moving. The browser keeps them.
- Only names are read. Stairs, station halls, drives to a door, ferries, exits and
  streets not yet built are left out.
- A name is only put where its street is straight for as long as the name, so a
  short or winding one has none until the reader is closer.

**Weather** — all from NOAA, which gives it to the public to use as desired:

- Rain: [Enterprise Rain Rate](https://registry.opendata.aws/noaa-ghe/), made from
  five weather satellites every ten minutes and published about twenty later.
- Cloud: the [Global Mosaic of Geostationary Satellite
  Imagery](https://registry.opendata.aws/noaa-gmgsi/), every hour.
- Tropical storms: the bulletins of the American hurricane and typhoon centres, from
  the [Global Forecast System's files](https://registry.opendata.aws/noaa-gfs-bdp-pds/),
  every six hours. In between, a storm is moved on the way it was going, for up to
  twelve hours.
- What is to come: the [Global Forecast
  System](https://registry.opendata.aws/noaa-gfs-bdp-pds/), a model of the whole world's
  weather, begun every six hours and here about four hours later. Rain is by the hour for
  a day and then every three; cloud is what satellites would see. Storms follow the
  [track it has for them](https://nomads.ncep.noaa.gov/pub/data/nccf/com/ens_tracker/prod/),
  for as long as it has one. How hard they will blow is left out, as the model is too coarse for it.
- Airport reports, for the score: the [Aviation Weather
  Center](https://aviationweather.gov/data/api/).

What is on the globe is averaged over squares of a tenth of a degree, so it is not
NOAA's own data any more, and NOAA has nothing to do with this site.

**City lights** — NASA's Black Marble. The whole Earth ships with the app
(`scripts/build-lights.py`); close up, the part in view is fetched from NASA's
Global Imagery Browse Services at the size of your screen.

**Stars** — behind the globe, all 5,044 that can be seen with the naked eye, and the
Milky Way. They are where they really are: what stands behind a country changes
through the day as the Earth turns, and goes with the time slider of the weather.
The stars are the list that comes with
[d3-celestial](https://github.com/ofrohn/d3-celestial) (Olaf Frohn, BSD licence, in
`web/public/data/stars-licence.txt`); the Milky Way is NASA's [Deep Star Maps
2020](https://science.nasa.gov/svs/deep-star-maps-2020/) (Goddard Scientific
Visualization Studio, from ESA's Gaia). `scripts/build-sky.py` makes both files, 48 KB
together.

**Pictures on links** — NASA's Blue Marble, in the public domain, with the outlines of
the globe over it. `scripts/build-cards.mjs` draws all 236 and the one of the page.

**Photos** — each outlet's own, from its feed, loaded straight from that outlet
and never stored here.

### Sources tested and rejected

Left out deliberately, rather than left in to fail quietly:

| Source | Why |
|---|---|
| Reuters | No public RSS feed; `reutersagency.com` redirects to a dead endpoint |
| Associated Press | No public RSS feed; third-party relays were unreliable |
| ReliefWeb | RSS returns 406, "Blocked due to bot activity" |
| In Arabic: Al Arabiya, Al Khaleej, Al-Araby Al-Jadeed, Al Mayadeen, Al Ayam, Al Jarida, Rai al-Youm, Makkah, NNA, Petra, Maan | Refuse automated readers (403) |
| Asharq Al-Awsat in Arabic | Refused every request, the English edition's too, once three feeds were asked for instead of one. The English one is read |
| In Arabic: Al Bayan, Emarat Al Youm, Al Ittihad, Al Qabas, Al Rai, Al Anba, Al Raya, Al Sharq, Alghad, Addustour, Youm7, Shorouk, Argaam, Shafaq | No feed, or one that is empty |
| Al Arabiya, Arab News, The New Arab, Arabian Business, Zawya, The Arab Weekly, Muscat Daily, Ahram, The Jordan Times, The Times of Israel, Morocco World News, Daily Sabah | Refuse automated readers (403) |
| CNBC, The Telegraph, USA Today, Politico Europe | The same |
| Dhaka Tribune, Khmer Times, Vietnam News, Mizzima, Frontier Myanmar, Borneo Bulletin, Tempo, Japan Today | The same |
| Kathimerini, MaltaToday, STA, The Slovenia Times, CdM | The same |
| Addis Standard, APA News, Sunday Standard, ZimLive, Seychelles News Agency | The same |
| The National (Papua New Guinea), EyeWitness News Bahamas, Antigua News Room, Positive News, Inside the Games | The same |
| Samoa News, Aruba Today, The Montserrat Reporter, the St. Thomas and St. Croix Source, Soualiga Post | The same |
| Vaterland (Liechtenstein), El Periòdic d'Andorra, Curaçao Chronicle, Journal de Saint-Barth, Inforpress, ANGOP, Total Slovenia News, Norfolk Online News, Pitcairn, Nauru, Kiribati and Tuvalu's own sites | No feed that answers |
| 24ora, Mas Noticia (Aruba) | In Papiamento, which the translator gets wrong |
| Guinness World Records | No feed. Records are read about in the outlets that report them |
| AllAfrica | Republishes other outlets' stories, which would make one report look like two |
| Dawn, The Korea Herald, Philippine Daily Inquirer, Business Recorder, IranWire | Answer everybody but Cloudflare, where this runs (403) |
| WAM, KUNA, QNA and BNA, the Gulf's state agencies | No feed that answers |
| CNN, The Peninsula, Rudaw, Nation, The Jakarta Post | No feed, or one that stopped updating |
| Stooq | Connection reset on every request |
| Yahoo Finance | Returns 429 to any non-browser client. Working around a bot check to take data a service is refusing is not something this project does, so the EIA's figures are used instead |
| EIA's own API | Refuses requests from Cloudflare with "Access Denied" before it reads the key, so the same figures are read from DataHub |
| OilPriceAPI | Its terms do not allow an exchange's prices to be shown to the public |
| Pyth, API Ninjas | Need a key |
| FRED | Refuses this app's name. Its API needs a key and would bring the EIA's figures half a day sooner |
| DBnomics | Its copy of the EIA's prices stopped in June 2026 |
| Hyperliquid | Its terms rule out automated reading |
| Reddit | Closed its feeds in November 2026, and its API to new requests |
| OpenStreetMap's own map tiles | Meant for its own site first, and may be closed to others without notice. OpenFreeMap has the same data for everybody |
| Bluesky | Lets anybody read an account or a topic, but not search posts, which this would need |
| Lemmy.ml | Its `robots.txt` rules out all automated reading. Lemmy.World's does not |
| GDELT TV API | Returned no clips even with a station filter; YouTube channel feeds cover TV instead |

---

## Testing

```bash
npm run typecheck
```

The worker and the browser bundle are typechecked separately and must be:
`@cloudflare/workers-types` redefines DOM globals such as `Element.append`,
which silently breaks every DOM call in the front end if they share a config.

```bash
npm run test:labels
```

Runs real headlines through the country, category and conflict rules. Most are
there because the live site once labelled them wrongly. When you see another,
add it to `scripts/labels-test.mjs`, fix the rule, and raise `LABELS_VERSION`
in `worker/sources/fetchers.ts` so stories already stored are relabelled.

```bash
npm run test:weather
```

Reads a small made-up sky in NOAA's own file format: that rain and cloud land where
the file has them, that airports are read and counted rightly, that storms are, and
that the score cannot be won by a blank map.

```bash
npm run test:fires
```

Holds up made-up sightings against the rules for [which fires](#which-fires) are
shown, where they are said to be and what they are called.

```bash
npm run test:pace
```

Checks how often sources are asked, and how long one that refuses is left alone.

```bash
npm run test:government
```

Puts leaders and [governments](#government) together from made-up pages of both
sources, each of which is behind the other in some of them.

```bash
npm run test:conflicts
```

Reads made-up files in UCDP's layout: which are taken, how their events are added
up, and what status comes of that beside the news.

```bash
npm run test:map
```

Holds the map against Wikidata: where three countries meet, how long borders are
said to be, and whose disputed places are. It also checks that every outline
closes, that borders join up, and that capitals and markers are in their own
country.

```bash
npm run test:shapes
```

Checks what the globe makes of those files: that every country is coloured once
and all over, that long straight borders run where they do on the ground, and
that all of it stays small enough for a phone. Also what the page asks of a phone
that has closed it before, that each country is looked at whole and not only its largest
island, and that each has its picture for a link.

```bash
npm run test:motion
```

Runs the camera on its own against a pretend screen and clock, so it takes a
second: the ground stays under the finger, nothing starts or stops with a lurch,
any movement can be caught by another, and with a bar over the bottom of the
picture the whole globe is above it. It also checks that a slow computer is
given fewer pixels to draw while things move, and that a fast one never is.

```bash
npm run test:sky
```

Holds the stars behind the globe against the positions astronomers give for eight of
them, and how far the sky has turned against a worked example in a textbook.

```bash
npm run test:search
```

Types into the search box without a browser: names in full, in part and
misspelt, and what has to come first for each. Every country has to be found
with nothing fetched, since the box is there before the news and the globe are.

```bash
npm run test:streets
```

Reads map tiles made for the test, and checks what counts as a street, that one cut
into pieces is put together again, and that names stand along their streets, clear
of each other and never upside down.

```bash
npm run test:live
```

Publishes a story to a stand-in source and checks that it is fetched, clustered,
scored, matched to its country and pushed over the socket; that a second outlet
confirms the same story in place; that a report in Arabic arrives in English
with its original, that a translation with a changed number does not, and that
nothing is lost while translation is down; that a few hours of weather fill by
themselves, checked against airports, and say so when they stop coming; that a
forecast follows them, is shown only once all of it is there, and takes storms along; that a new
discussion is pushed and is not taken for news; that a small island's French paper
shows on its own page only, and an older report where there is nothing newer; and
that unchanged feeds cost a 304.
The translator is a stand-in, so the test costs nothing. The
sweep, storage and push are the real ones. Only the upstream is sample data,
and sources are asked ten times as often so it finishes in under two minutes.

```bash
npm run test:alerts
```

Checks the encryption against the worked example in RFC 8291, then plays three
phones: they ask for alerts, read what they are sent, change their countries and
leave. Only the push services are a stand-in. It also checks that an address
which is not a push service is refused.

```bash
npm run test:ui
```

Needs `npm run build` first, and a Chromium: `npx playwright install chromium`.
Three readers use the app at once in a real browser: one at a desk, one on a
phone, and one who leaves it open while news and an earthquake arrive and the
connection drops. Console errors and failed requests fail the run.

```bash
npm run verify-sources
```

Asks every real upstream, asserts the fields the app reads, and prints a live
sample. Exits non-zero if a required source fails.

```bash
npm run accuracy-check
```

Compares what a running app serves with the original sources. It does not reuse
the worker's queries: it asks Wikidata and the outlets itself, so a bug in the
worker cannot hide behind itself.

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and every pull request:

- **Typecheck and build**, then the build is handed to the two test jobs.
- **Live updates**, **Alerts** and **Browser test**, all against sample news, so a slow or
  blocked upstream never fails a pull request. Screenshots are uploaded whether
  the browser test passes or fails.
- **Source health** runs `verify-sources` on `main` and on demand, never on a
  pull request, and never blocks.

## Static preview

```bash
npm run build:preview
```

Captures what a running worker is serving and ships it beside the normal build
in `preview/`, which is git-ignored. It opens anywhere, with no server, and
carries a notice with the time it was captured. Needs the app running on
`http://127.0.0.1:8787`.

## Architecture

```
shared/live.ts      What the worker and the browser agree on: story shape,
                    filter rules, live messages
shared/weather.ts   The same for the weather, and its score
worker/
  index.ts          Front door: static files, and everything else to the hub
  share.ts          What a link says of itself where it is shared
  hub.ts            The Durable Object: asks sources, keeps news, pushes changes
  store.ts          Its SQLite storage
  weather.ts        Another Durable Object: keeps the last day of weather and
                    the forecast
  alerts.ts         Who hears about which story, and when
  pace.ts           How often to look for news, by who is waiting for it
  rollup.ts         Items to stories, statuses and counts; what changed between two
  api.ts            The read endpoints
  sources/          One module per upstream, each returning data and health
  lib/
    http.ts         Single outbound path: timeouts, validators, dev bridge
    xml.ts          RSS, Atom and RDF reader (no DOMParser in Workers)
    match.ts        Attaches countries to text
    categorize.ts   Keyword classifier, including the good-news rule
    dedupe.ts       Story clustering and the independence rule
    status.ts       Conflict status derivation
    score.ts        Accuracy scoring and band gating
    outlets.ts      Feeds, outlet names and who owns whom
    translate.ts    Reports into English, and the checks on the result
    push.ts         Web Push: signing and encrypting an alert
    where.ts        Which country a headline puts the fighting in
    city.ts         Which city a story happened in
    hdf5.ts         Reads the format NOAA's satellite grids come in
    sky.ts          From those grids to the pictures on the globe
    grib.ts         Reads the format its forecast comes in
    forecast.ts     From that to the same kind of pictures, and how it did
    fires.ts        Which of the spots satellites saw glowing are large fires
web/src/
  main.ts           Wires the reader, the news and the views together
  model.ts          The news on this page, kept current by the live connection
  state.ts          What the reader chose, mirrored to the URL
  prefs.ts          Watchlist, layers and last visit, kept in the browser
  alerts.ts         Asks for alerts on this device. public/sw.js shows them
  api.ts            Typed client and the live connection
  globe.ts          Cesium: imagery, statuses, names, dots, quakes, flight
  pace.ts           How finely to draw while things move, on this computer
  air.ts            The air round the edge, at an eighth of the engine's cost
  land.ts           Countries: fills, borders and coasts, each in several details
  shapes.ts         Makes those out of the map files, in shapes.worker.ts
  ink.ts            Draws them, from plain lists on the graphics card
  steady.ts         Asks less of a phone that closed the page
  no-globe.ts       Stands in for the globe where there is none
  near.ts           Fine borders and towns, loaded for the part in view
  streets.ts        Names of streets, close to the ground
  street-map.ts     Reads streets from a map tile, and finds room for their names
  towns.ts          Names of towns
  marks.ts, label.ts    What those share: coming and going, and how a name is drawn
  earth.ts          Day, night and city lights
  space.ts          What is behind the globe: the glow of its air, the sun and the stars
  stars.ts          Where the stars are at a given time
  sky.ts            Rain and cloud: drawing them, and going through the day
  hazards.ts        The storms and fires there are now
  find.ts           What was meant by what is typed in the search box
  ui/               One module per part of the page
scripts/
  build-shapes.mjs      Makes the shapes of countries, by hand, from OpenStreetMap
  build-borders.mjs     The same for the fine borders and the towns
  build-places.mjs      Gives the worker the towns that are on the map
  city-names.mjs        What English newspapers call them
  build-countries.mjs   Generates the country registry from those shapes
  build-search.mjs      What the search box looks through, from both of those:
                        the countries as part of the page, the towns as a file
  build-lights.py       Draws the city lights from NASA's survey
  build-sky.py          Makes the stars and the Milky Way behind the globe
  build-cards.mjs       Draws the picture that a link to each country shows
  with-fixture.mjs      Runs the app, or a test, against sample news
  fixture-bridge.mjs    The sample sources
  dev-fetch-bridge.mjs  Local relay for workerd's DNS limitation
```

**One loop.** An alarm fires, the sources that are due are asked with
`If-None-Match`, new items are stored, stories are re-clustered, and the
difference from what readers already have is sent to them. One object does all
of it because it is one global feed and everyone sees the same one.

**Every change has a number.** Each push carries a revision. A page that missed
one, because it slept or lost its connection, sees the gap and reloads its data
once. If sockets are blocked on a network, the page falls back to asking once a
minute and says so.

<a id="links"></a>
**A link says what it leads to.** The apps that show links do not run the page; they
read a few tags in it. So the page passes through the worker, which fills those in for
the country or city in the address and asks the hub for the story. A reader's own
browser shows none of that, and is not made to wait for it. If the hub does not answer
in four seconds the link goes without a headline. The pictures say nothing of war or
peace, because a chat keeps them long after that has changed.

**Search is answered in the page.** The first time the box is used it fetches
one file of names (205 KB), and from then on each letter takes a few milliseconds
and no request. The globe stops turning by itself meanwhile.

**Sharp when still, quick when moving.** Everything is drawn at the screen's full
sharpness once it stands still. If a computer cannot keep up while the globe is
dragged or the weather plays, it is given fewer pixels until the movement ends;
one that keeps up never is. On a computer too slow for it the globe does not turn
by itself.

**The same filter runs on both sides**, from `shared/live.ts`, so a story pushed
to a filtered page appears exactly when the server would have included it.

**Country geometry** is generated from packaged reference datasets: Natural
Earth polygons, ISO 3166 codes, capitals and continents. No geography is
hand-authored.

## Known limits

- **GDELT rate-limits datacenter IPs.** It returns 429 regardless of request
  spacing from some hosts, including CI containers. From Cloudflare it answers
  at times and refuses for hours at others, even when asked twice an hour.
  `/api/health` says how it is going. It adds about one report in sixteen, so
  the news goes on without it.
- **"At peace" needs UCDP's word for it**, and no outlet reporting fighting that week.
  If UCDP's files fall five months behind, no country is called at peace.
- **"As it is published" means as feeds are updated.** The wires are asked once a
  minute while a page is open. An outlet that updates its feed late arrives
  late, and one asked every three to five minutes can be that far behind.
- **Translation is by machine.** It is accurate on the headlines it was tried on,
  and it can still misread a name or an idiom. The outlet's own headline is one
  click away. A report waits up to a minute or so to be translated, up to twenty
  minutes from the papers of small places, and once the day's free allowance is
  used, until midnight UTC.
- **Some places have no news.** Nobody lives on Heard Island, the French Southern
  Lands or, but for a few staff, South Georgia and the Chagos. Tuvalu, Nauru,
  Kiribati, Norfolk Island and Tokelau have no paper with a feed, so their pages
  fill only when somebody else writes about them. Pitcairn and Saint-Barthélemy
  have only the search by name, which GDELT often refuses to answer.
- **Confirmation needs breadth.** A story that one outlet carries, or only sites
  whose owner is not known, reads "Reported".
- **Country tagging is keyword-based.** It matches names, capitals and
  demonyms, requiring a second signal for ambiguous ones (Turkey, Georgia,
  Chad). Every item shows which rule tagged it, under the score breakdown.
- **Cities are found by rules, and only where it is said plainly.** A story about a
  city that says so in other words stays on its country, and now and then one is put
  on a city it only mentions. A summary's city counts for less than a headline's: not
  where it is a government ("anger at Moscow"), somebody's place of work, long before the
  news, a good way off, or in a country the headline is not about. On 95 reports the
  rules had not been written from, 5 were put on the wrong city by their summary and 6
  more could be argued about. A city is one point: which street or district is not known.
- **The weather is not for safety.** What was seen is 25 to 35 minutes old while someone
  is looking, and light rain, snow and drizzle are often missed. The forecast is one
  model's, up to ten hours after it was begun, and gives no warnings. For those there
  is your weather service. Nobody should go to sea by it.
- **A list of a government can be behind.** One change in several may reach neither
  source for weeks, mostly in small countries, and names from other scripts are
  spelled as each source spells them. The page says what day a list is from.
- **Wikidata completeness varies.** The African Union returns 54 of 55 members.
  The app shows what the source holds and links to it rather than patching
  gaps from memory.
- **Headlines are publish-time snapshots.** Outlets rewrite headlines after
  publication, live blogs and Q&A pieces especially. The app stores the
  headline as it stood at ingest, with the publish time and a link out; it does
  not claim the headline is still the current one. `accuracy-check.mjs` tests
  attribution, which must hold, and reports headline drift separately.
- **Cesium is a large bundle** (~1.1 MB gzipped). It is split into its own
  chunk so app changes do not force a re-download.
- **Phones close pages that take too much memory**, without telling the page. One
  that was closed comes back with a lighter globe, and closed again with the news
  alone, for a day each or until the reader asks for the globe again
  (`steady.ts`). An iPhone that has to close it twice running says "A problem
  repeatedly occurred", and this is there to avoid that. The room it takes was
  measured in Safari's engine on Linux, not on a real iPhone.
- **Alerts depend on the phone.** They are sent within a minute or so of the
  second outlet's report being found. While no page is open the wires are asked
  every two minutes, other main outlets every six to ten and national papers
  every half hour, so an alert can be that far behind. A phone that is saving
  power can hold it longer.
