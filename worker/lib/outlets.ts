import type { Outlet } from '../types';

/**
 * Outlets we poll directly. Each entry names the publisher, its ownership
 * group and its home country, because the "confirmed" rule counts distinct
 * owners rather than distinct URLs.
 */
export interface FeedDef {
  id: string;
  /** RSS, Atom or RDF. Parsed by lib/xml.ts, which handles all three. */
  url: string;
  outlet: Outlet;
  /** 'news' for text reporting; 'tv' for broadcaster video channels. */
  sourceType: 'news' | 'tv';
  /** Feeds that only ever carry one topic pre-tag their items. */
  forceCategory?: string;
  /**
   * Transient-failure retries for this feed. Only set where a source was
   * measured to be intermittent; a feed that is down should fail fast.
   */
  retries?: number;
  /** Statuses this feed treats as transient, where they differ from default. */
  retryStatuses?: readonly number[];
}

const O = (domain: string, name: string, owner: string, country: string | null): Outlet => ({
  domain,
  name,
  owner,
  country,
});

/**
 * Text news feeds. Spread across owners and countries on purpose: two outlets
 * under one owner cannot confirm each other, so a list weighted to one group
 * would rarely produce a confirmed story.
 *
 * `/api/health` says how each one is answering. These were removed after
 * testing rather than left in to fail quietly:
 *   - Reuters (reutersagency.com) redirects to a dead endpoint; Reuters has no
 *     public RSS feed any more.
 *   - Associated Press has no public RSS feed; third-party relays for it were
 *     unreliable.
 *   - ReliefWeb's RSS returns 406 "Blocked due to bot activity".
 *   - CBC's world feed timed out on every attempt, direct and relayed.
 * Adding an outlet means adding one entry here plus a probe in the harness.
 */
export const NEWS_FEEDS: FeedDef[] = [
  // One outlet publishes many sections, and a single "world" feed misses most
  // of what it runs. These all resolve to the same Outlet objects, so adding
  // them widens coverage without inflating the independent-owner count that
  // the confirmation rule depends on.
  { id: 'bbc-top', url: 'https://feeds.bbci.co.uk/news/rss.xml', outlet: O('bbc.co.uk', 'BBC News', 'BBC', 'GB'), sourceType: 'news' },
  { id: 'bbc-africa', url: 'https://feeds.bbci.co.uk/news/world/africa/rss.xml', outlet: O('bbc.co.uk', 'BBC News', 'BBC', 'GB'), sourceType: 'news' },
  { id: 'bbc-asia', url: 'https://feeds.bbci.co.uk/news/world/asia/rss.xml', outlet: O('bbc.co.uk', 'BBC News', 'BBC', 'GB'), sourceType: 'news' },
  { id: 'bbc-europe', url: 'https://feeds.bbci.co.uk/news/world/europe/rss.xml', outlet: O('bbc.co.uk', 'BBC News', 'BBC', 'GB'), sourceType: 'news' },
  { id: 'bbc-mideast', url: 'https://feeds.bbci.co.uk/news/world/middle_east/rss.xml', outlet: O('bbc.co.uk', 'BBC News', 'BBC', 'GB'), sourceType: 'news' },
  { id: 'bbc-us-canada', url: 'https://feeds.bbci.co.uk/news/world/us_and_canada/rss.xml', outlet: O('bbc.co.uk', 'BBC News', 'BBC', 'GB'), sourceType: 'news' },
  { id: 'bbc-latam', url: 'https://feeds.bbci.co.uk/news/world/latin_america/rss.xml', outlet: O('bbc.co.uk', 'BBC News', 'BBC', 'GB'), sourceType: 'news' },
  { id: 'bbc-business', url: 'https://feeds.bbci.co.uk/news/business/rss.xml', outlet: O('bbc.co.uk', 'BBC News', 'BBC', 'GB'), sourceType: 'news' },
  { id: 'bbc-science', url: 'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml', outlet: O('bbc.co.uk', 'BBC News', 'BBC', 'GB'), sourceType: 'news' },
  { id: 'bbc-politics', url: 'https://feeds.bbci.co.uk/news/politics/rss.xml', outlet: O('bbc.co.uk', 'BBC News', 'BBC', 'GB'), sourceType: 'news' },

  { id: 'guardian-intl', url: 'https://www.theguardian.com/international/rss', outlet: O('theguardian.com', 'The Guardian', 'Guardian Media Group', 'GB'), sourceType: 'news' },
  { id: 'guardian-mideast', url: 'https://www.theguardian.com/world/middleeast/rss', outlet: O('theguardian.com', 'The Guardian', 'Guardian Media Group', 'GB'), sourceType: 'news' },
  { id: 'guardian-africa', url: 'https://www.theguardian.com/world/africa/rss', outlet: O('theguardian.com', 'The Guardian', 'Guardian Media Group', 'GB'), sourceType: 'news' },
  { id: 'guardian-asia', url: 'https://www.theguardian.com/world/asia/rss', outlet: O('theguardian.com', 'The Guardian', 'Guardian Media Group', 'GB'), sourceType: 'news' },
  { id: 'guardian-americas', url: 'https://www.theguardian.com/world/americas/rss', outlet: O('theguardian.com', 'The Guardian', 'Guardian Media Group', 'GB'), sourceType: 'news' },
  { id: 'guardian-europe', url: 'https://www.theguardian.com/world/europe-news/rss', outlet: O('theguardian.com', 'The Guardian', 'Guardian Media Group', 'GB'), sourceType: 'news' },
  { id: 'guardian-business', url: 'https://www.theguardian.com/business/rss', outlet: O('theguardian.com', 'The Guardian', 'Guardian Media Group', 'GB'), sourceType: 'news' },
  { id: 'guardian-env', url: 'https://www.theguardian.com/environment/rss', outlet: O('theguardian.com', 'The Guardian', 'Guardian Media Group', 'GB'), sourceType: 'news' },

  { id: 'dw-all', url: 'https://rss.dw.com/rdf/rss-en-all', outlet: O('dw.com', 'Deutsche Welle', 'Deutsche Welle', 'DE'), sourceType: 'news' },
  { id: 'dw-business', url: 'https://rss.dw.com/rdf/rss-en-bus', outlet: O('dw.com', 'Deutsche Welle', 'Deutsche Welle', 'DE'), sourceType: 'news' },
  { id: 'dw-asia', url: 'https://rss.dw.com/rdf/rss-en-asia', outlet: O('dw.com', 'Deutsche Welle', 'Deutsche Welle', 'DE'), sourceType: 'news' },
  { id: 'dw-europe', url: 'https://rss.dw.com/rdf/rss-en-eu', outlet: O('dw.com', 'Deutsche Welle', 'Deutsche Welle', 'DE'), sourceType: 'news' },

  { id: 'france24-africa', url: 'https://www.france24.com/en/africa/rss', outlet: O('france24.com', 'France 24', 'France Medias Monde', 'FR'), sourceType: 'news' },
  { id: 'france24-mideast', url: 'https://www.france24.com/en/middle-east/rss', outlet: O('france24.com', 'France 24', 'France Medias Monde', 'FR'), sourceType: 'news' },
  { id: 'france24-asia', url: 'https://www.france24.com/en/asia-pacific/rss', outlet: O('france24.com', 'France 24', 'France Medias Monde', 'FR'), sourceType: 'news' },
  { id: 'france24-americas', url: 'https://www.france24.com/en/americas/rss', outlet: O('france24.com', 'France 24', 'France Medias Monde', 'FR'), sourceType: 'news' },
  { id: 'france24-europe', url: 'https://www.france24.com/en/europe/rss', outlet: O('france24.com', 'France 24', 'France Medias Monde', 'FR'), sourceType: 'news' },

  { id: 'npr-news', url: 'https://feeds.npr.org/1001/rss.xml', outlet: O('npr.org', 'NPR', 'NPR', 'US'), sourceType: 'news' },
  { id: 'npr-business', url: 'https://feeds.npr.org/1006/rss.xml', outlet: O('npr.org', 'NPR', 'NPR', 'US'), sourceType: 'news' },
  { id: 'npr-politics', url: 'https://feeds.npr.org/1014/rss.xml', outlet: O('npr.org', 'NPR', 'NPR', 'US'), sourceType: 'news' },

  // Section ids verified against each feed's own <title>, not assumed.
  { id: 'scmp-china', url: 'https://www.scmp.com/rss/4/feed', outlet: O('scmp.com', 'South China Morning Post', 'Alibaba Group', 'HK'), sourceType: 'news' },
  { id: 'scmp-hongkong', url: 'https://www.scmp.com/rss/2/feed', outlet: O('scmp.com', 'South China Morning Post', 'Alibaba Group', 'HK'), sourceType: 'news' },
  { id: 'scmp-business', url: 'https://www.scmp.com/rss/92/feed', outlet: O('scmp.com', 'South China Morning Post', 'Alibaba Group', 'HK'), sourceType: 'news' },
  { id: 'scmp-economy', url: 'https://www.scmp.com/rss/12/feed', outlet: O('scmp.com', 'South China Morning Post', 'Alibaba Group', 'HK'), sourceType: 'news' },

  { id: 'bbc-world', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', outlet: O('bbc.co.uk', 'BBC News', 'BBC', 'GB'), sourceType: 'news' },
  { id: 'aljazeera-all', url: 'https://www.aljazeera.com/xml/rss/all.xml', outlet: O('aljazeera.com', 'Al Jazeera', 'Al Jazeera Media Network', 'QA'), sourceType: 'news' },
  { id: 'guardian-world', url: 'https://www.theguardian.com/world/rss', outlet: O('theguardian.com', 'The Guardian', 'Guardian Media Group', 'GB'), sourceType: 'news' },
  { id: 'npr-world', url: 'https://feeds.npr.org/1004/rss.xml', outlet: O('npr.org', 'NPR', 'NPR', 'US'), sourceType: 'news' },
  { id: 'dw-world', url: 'https://rss.dw.com/rdf/rss-en-world', outlet: O('dw.com', 'Deutsche Welle', 'Deutsche Welle', 'DE'), sourceType: 'news' },
  { id: 'france24', url: 'https://www.france24.com/en/rss', outlet: O('france24.com', 'France 24', 'France Medias Monde', 'FR'), sourceType: 'news' },
  { id: 'un-news', url: 'https://news.un.org/feed/subscribe/en/news/all/rss.xml', outlet: O('news.un.org', 'UN News', 'United Nations', null), sourceType: 'news' },
  { id: 'scmp-news', url: 'https://www.scmp.com/rss/91/feed', outlet: O('scmp.com', 'South China Morning Post', 'Alibaba Group', 'HK'), sourceType: 'news' },

  // One feed each, from owners nothing above shares. These are what lets a
  // story be corroborated, and the only ones reporting from many of these places.
  { id: 'sky-world', url: 'https://feeds.skynews.com/feeds/rss/world.xml', outlet: O('news.sky.com', 'Sky News', 'Comcast', 'GB'), sourceType: 'news' },
  { id: 'independent-world', url: 'https://www.independent.co.uk/news/world/rss', outlet: O('independent.co.uk', 'The Independent', 'Independent Digital News & Media', 'GB'), sourceType: 'news' },
  { id: 'nyt-world', url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml', outlet: O('nytimes.com', 'The New York Times', 'The New York Times Company', 'US'), sourceType: 'news' },
  { id: 'cbs-world', url: 'https://www.cbsnews.com/latest/rss/world', outlet: O('cbsnews.com', 'CBS News', 'Paramount', 'US'), sourceType: 'news' },
  { id: 'abcnews-intl', url: 'https://abcnews.go.com/abcnews/internationalheadlines', outlet: O('abcnews.go.com', 'ABC News', 'The Walt Disney Company', 'US'), sourceType: 'news' },
  { id: 'pbs-world', url: 'https://www.pbs.org/newshour/feeds/rss/world', outlet: O('pbs.org', 'PBS NewsHour', 'PBS', 'US'), sourceType: 'news' },
  { id: 'euronews', url: 'https://www.euronews.com/rss?format=mrss&level=theme&name=news', outlet: O('euronews.com', 'Euronews', 'Euronews', 'FR'), sourceType: 'news' },
  { id: 'politico-eu', url: 'https://www.politico.eu/feed/', outlet: O('politico.eu', 'Politico Europe', 'Axel Springer', 'BE'), sourceType: 'news' },
  { id: 'lemonde-en', url: 'https://www.lemonde.fr/en/international/rss_full.xml', outlet: O('lemonde.fr', 'Le Monde', 'Groupe Le Monde', 'FR'), sourceType: 'news' },
  { id: 'kyiv-independent', url: 'https://kyivindependent.com/news-archive/rss/', outlet: O('kyivindependent.com', 'The Kyiv Independent', 'The Kyiv Independent', 'UA'), sourceType: 'news' },
  { id: 'cna-asia', url: 'https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6511', outlet: O('channelnewsasia.com', 'CNA', 'Mediacorp', 'SG'), sourceType: 'news' },
  { id: 'hindu-world', url: 'https://www.thehindu.com/news/international/feeder/default.rss', outlet: O('thehindu.com', 'The Hindu', 'The Hindu Group', 'IN'), sourceType: 'news' },
  { id: 'toi-world', url: 'https://timesofindia.indiatimes.com/rssfeeds/296589292.cms', outlet: O('timesofindia.indiatimes.com', 'The Times of India', 'Times Group', 'IN'), sourceType: 'news' },
  { id: 'dawn', url: 'https://www.dawn.com/feeds/home', outlet: O('dawn.com', 'Dawn', 'Dawn Media Group', 'PK'), sourceType: 'news' },
  { id: 'japantimes', url: 'https://www.japantimes.co.jp/feed/', outlet: O('japantimes.co.jp', 'The Japan Times', 'The Japan Times', 'JP'), sourceType: 'news' },
  { id: 'yonhap', url: 'https://en.yna.co.kr/RSS/news.xml', outlet: O('yna.co.kr', 'Yonhap', 'Yonhap News Agency', 'KR'), sourceType: 'news' },
  { id: 'abc-au', url: 'https://www.abc.net.au/news/feed/51120/rss.xml', outlet: O('abc.net.au', 'ABC Australia', 'Australian Broadcasting Corporation', 'AU'), sourceType: 'news' },
  { id: 'globalnews-ca', url: 'https://globalnews.ca/world/feed/', outlet: O('globalnews.ca', 'Global News', 'Corus Entertainment', 'CA'), sourceType: 'news' },
  { id: 'toi-israel', url: 'https://www.timesofisrael.com/feed/', outlet: O('timesofisrael.com', 'The Times of Israel', 'The Times of Israel', 'IL'), sourceType: 'news' },
  { id: 'arabnews', url: 'https://www.arabnews.com/rss.xml', outlet: O('arabnews.com', 'Arab News', 'Saudi Research and Media Group', 'SA'), sourceType: 'news' },
  { id: 'middleeasteye', url: 'https://www.middleeasteye.net/rss', outlet: O('middleeasteye.net', 'Middle East Eye', 'Middle East Eye', 'GB'), sourceType: 'news' },
  { id: 'premiumtimes-ng', url: 'https://www.premiumtimesng.com/feed', outlet: O('premiumtimesng.com', 'Premium Times', 'Premium Times', 'NG'), sourceType: 'news' },
  { id: 'dailymaverick', url: 'https://www.dailymaverick.co.za/dmrss/', outlet: O('dailymaverick.co.za', 'Daily Maverick', 'Daily Maverick', 'ZA'), sourceType: 'news' },
  { id: 'mercopress', url: 'https://en.mercopress.com/rss/', outlet: O('mercopress.com', 'MercoPress', 'MercoPress', 'UY'), sourceType: 'news' },
];

/**
 * Broadcaster channels. These supply titles and links to video only, never
 * transcripts or claims, so they are listed as press/TV records.
 */
/*
 * Broadcast channels, carried as titles and links only.
 *
 * YouTube's feed endpoint is heavily intermittent from a datacenter address:
 * the same channel and the same honest User-Agent returned 404 and 200 about
 * evenly across repeated probes, so every entry here retries, and 404 counts
 * as transient for these feeds alone.
 *
 * Only channels whose identity was confirmed from the feed's OWN <title> are
 * listed. Removed after probing:
 *
 *   Al Jazeera English  the channel page embeds several channel ids and the
 *                       two candidates it yielded never returned a feed, so
 *                       the id could not be confirmed. Al Jazeera text
 *                       reporting is already carried by aljazeera-all.
 *   DW News             UCbbS1GE942k3UVqpLklyhIA does return a feed, but its
 *                       title is "DW Podcasts", not DW News. It was labelled
 *                       DW News here, which was wrong. DW text reporting is
 *                       carried by the dw-* feeds.
 *   United Nations      no channel id could be resolved from the handle page
 *                       across repeated attempts. UN News text is carried by
 *                       the un-news feed.
 */
export const TV_FEEDS: FeedDef[] = [
  {
    id: 'yt-bbcnews',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC16niRr50-MSBwiO3YDb3RA',
    outlet: O('youtube.com/@BBCNews', 'BBC News (YouTube)', 'BBC', 'GB'),
    sourceType: 'tv',
    retries: 4,
    retryStatuses: [0, 404, 500, 502, 503, 504],
  },
  {
    id: 'yt-whitehouse',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCYxRlFDqcWM4y7FfpiAN3KQ',
    outlet: O('youtube.com/@WhiteHouse', 'The White House (YouTube)', 'United States Government', 'US'),
    sourceType: 'tv',
    forceCategory: 'press',
    retries: 4,
    retryStatuses: [0, 404, 500, 502, 503, 504],
  },
];

/**
 * Ownership groups keyed by the domains they control. Used to collapse
 * sibling outlets so they cannot corroborate one another.
 */
const OWNERSHIP: Record<string, string> = {
  'bbc.com': 'BBC',
  'bbc.co.uk': 'BBC',
  'cnn.com': 'Warner Bros. Discovery',
  'nytimes.com': 'The New York Times Company',
  'washingtonpost.com': 'Nash Holdings',
  'wsj.com': 'News Corp',
  'nypost.com': 'News Corp',
  'thetimes.co.uk': 'News Corp',
  'thesun.co.uk': 'News Corp',
  'foxnews.com': 'Fox Corporation',
  'reuters.com': 'Thomson Reuters',
  'apnews.com': 'Associated Press',
  'aljazeera.com': 'Al Jazeera Media Network',
  'theguardian.com': 'Guardian Media Group',
  'telegraph.co.uk': 'Telegraph Media Group',
  'independent.co.uk': 'Independent Digital News & Media',
  'dailymail.co.uk': 'DMG Media',
  'metro.co.uk': 'DMG Media',
  'npr.org': 'NPR',
  'pbs.org': 'PBS',
  'dw.com': 'Deutsche Welle',
  'france24.com': 'France Medias Monde',
  'rfi.fr': 'France Medias Monde',
  'lemonde.fr': 'Groupe Le Monde',
  'spiegel.de': 'Spiegel-Verlag',
  'faz.net': 'FAZIT-Stiftung',
  'cbc.ca': 'CBC/Radio-Canada',
  'ctvnews.ca': 'Bell Media',
  'globalnews.ca': 'Corus Entertainment',
  'abc.net.au': 'Australian Broadcasting Corporation',
  'news.com.au': 'News Corp',
  'smh.com.au': 'Nine Entertainment',
  'theage.com.au': 'Nine Entertainment',
  'scmp.com': 'Alibaba Group',
  'straitstimes.com': 'SPH Media',
  'japantimes.co.jp': 'The Japan Times',
  'nhk.or.jp': 'NHK',
  'thehindu.com': 'The Hindu Group',
  'indiatimes.com': 'Times Group',
  'timesofindia.indiatimes.com': 'Times Group',
  'ndtv.com': 'Adani Group',
  'hindustantimes.com': 'HT Media',
  'dawn.com': 'Dawn Media Group',
  'haaretz.com': 'M. DuMont Schauberg / Schocken',
  'timesofisrael.com': 'The Times of Israel',
  'jpost.com': 'Jerusalem Post Group',
  'tass.com': 'Russian Government',
  'rt.com': 'Russian Government',
  'sputniknews.com': 'Russian Government',
  'xinhuanet.com': 'Chinese Government',
  'globaltimes.cn': 'Chinese Government',
  'cgtn.com': 'Chinese Government',
  'presstv.ir': 'Iranian Government',
  'kyivindependent.com': 'The Kyiv Independent',
  'pravda.com.ua': 'Ukrayinska Pravda',
  'news.un.org': 'United Nations',
  'reliefweb.int': 'United Nations',
  'bloomberg.com': 'Bloomberg L.P.',
  'ft.com': 'Nikkei',
  'economist.com': 'The Economist Group',
  'politico.com': 'Axel Springer',
  'politico.eu': 'Axel Springer',
  'businessinsider.com': 'Axel Springer',
  'axios.com': 'Cox Enterprises',
  'thehill.com': 'Nexstar Media Group',
  'newsweek.com': 'Newsweek Publishing',
  'usatoday.com': 'Gannett',
  'latimes.com': 'Nant Capital',
  'nbcnews.com': 'Comcast',
  'cnbc.com': 'Comcast',
  'msnbc.com': 'Comcast',
  'abcnews.go.com': 'The Walt Disney Company',
  'cbsnews.com': 'Paramount',
  'voanews.com': 'United States Agency for Global Media',
  'rferl.org': 'United States Agency for Global Media',
  'africanews.com': 'Euronews',
  'euronews.com': 'Euronews',
  'arabnews.com': 'Saudi Research and Media Group',
  'thenationalnews.com': 'International Media Investments',
  'middleeasteye.net': 'Middle East Eye',
  'anadoluagency.com': 'Turkish Government',
  'aa.com.tr': 'Turkish Government',
  'trtworld.com': 'Turkish Government',
  'yna.co.kr': 'Yonhap News Agency',
  'koreaherald.com': 'Herald Corporation',
  'channelnewsasia.com': 'Mediacorp',
  'bangkokpost.com': 'Post Publishing',
  'jakartapost.com': 'PT Bina Media Tenggara',
  'batimes.com.ar': 'Grupo Perfil',
  'folha.uol.com.br': 'Grupo Folha',
  'globo.com': 'Grupo Globo',
  'g1.globo.com': 'Grupo Globo',
  'clarin.com': 'Grupo Clarin',
  'eluniversal.com.mx': 'El Universal',
  'elpais.com': 'PRISA',
  'infobae.com': 'Infobae',
  'mg.co.za': 'Mail & Guardian',
  'news24.com': 'Naspers',
  'premiumtimesng.com': 'Premium Times',
  'punchng.com': 'Punch Nigeria',
  'nation.africa': 'Nation Media Group',
  'theeastafrican.co.ke': 'Nation Media Group',
  'thestar.co.ke': 'Radio Africa Group',
};

/** What the outlets above call themselves. A domain rarely spells it. */
const NAMES: Record<string, string> = {
  'bbc.com': 'BBC News',
  'bbc.co.uk': 'BBC News',
  'cnn.com': 'CNN',
  'nytimes.com': 'The New York Times',
  'washingtonpost.com': 'The Washington Post',
  'wsj.com': 'The Wall Street Journal',
  'nypost.com': 'New York Post',
  'thetimes.co.uk': 'The Times',
  'thesun.co.uk': 'The Sun',
  'foxnews.com': 'Fox News',
  'reuters.com': 'Reuters',
  'apnews.com': 'AP News',
  'aljazeera.com': 'Al Jazeera',
  'theguardian.com': 'The Guardian',
  'telegraph.co.uk': 'The Telegraph',
  'independent.co.uk': 'The Independent',
  'dailymail.co.uk': 'Daily Mail',
  'metro.co.uk': 'Metro',
  'npr.org': 'NPR',
  'pbs.org': 'PBS',
  'dw.com': 'Deutsche Welle',
  'france24.com': 'France 24',
  'rfi.fr': 'RFI',
  'lemonde.fr': 'Le Monde',
  'spiegel.de': 'Der Spiegel',
  'faz.net': 'FAZ',
  'cbc.ca': 'CBC News',
  'ctvnews.ca': 'CTV News',
  'globalnews.ca': 'Global News',
  'abc.net.au': 'ABC News (Australia)',
  'news.com.au': 'news.com.au',
  'smh.com.au': 'The Sydney Morning Herald',
  'theage.com.au': 'The Age',
  'scmp.com': 'South China Morning Post',
  'straitstimes.com': 'The Straits Times',
  'japantimes.co.jp': 'The Japan Times',
  'nhk.or.jp': 'NHK',
  'thehindu.com': 'The Hindu',
  'indiatimes.com': 'India Times',
  'timesofindia.indiatimes.com': 'The Times of India',
  'ndtv.com': 'NDTV',
  'hindustantimes.com': 'Hindustan Times',
  'dawn.com': 'Dawn',
  'haaretz.com': 'Haaretz',
  'timesofisrael.com': 'The Times of Israel',
  'jpost.com': 'The Jerusalem Post',
  'tass.com': 'TASS',
  'rt.com': 'RT',
  'sputniknews.com': 'Sputnik',
  'xinhuanet.com': 'Xinhua',
  'globaltimes.cn': 'Global Times',
  'cgtn.com': 'CGTN',
  'presstv.ir': 'Press TV',
  'kyivindependent.com': 'The Kyiv Independent',
  'pravda.com.ua': 'Ukrainska Pravda',
  'news.un.org': 'UN News',
  'reliefweb.int': 'ReliefWeb',
  'bloomberg.com': 'Bloomberg',
  'ft.com': 'Financial Times',
  'economist.com': 'The Economist',
  'politico.com': 'Politico',
  'politico.eu': 'Politico Europe',
  'businessinsider.com': 'Business Insider',
  'axios.com': 'Axios',
  'thehill.com': 'The Hill',
  'newsweek.com': 'Newsweek',
  'usatoday.com': 'USA Today',
  'latimes.com': 'Los Angeles Times',
  'nbcnews.com': 'NBC News',
  'cnbc.com': 'CNBC',
  'msnbc.com': 'MSNBC',
  'abcnews.go.com': 'ABC News',
  'cbsnews.com': 'CBS News',
  'voanews.com': 'Voice of America',
  'rferl.org': 'RFE/RL',
  'africanews.com': 'Africanews',
  'euronews.com': 'Euronews',
  'arabnews.com': 'Arab News',
  'thenationalnews.com': 'The National',
  'middleeasteye.net': 'Middle East Eye',
  'anadoluagency.com': 'Anadolu Agency',
  'aa.com.tr': 'Anadolu Agency',
  'trtworld.com': 'TRT World',
  'yna.co.kr': 'Yonhap',
  'koreaherald.com': 'The Korea Herald',
  'channelnewsasia.com': 'CNA',
  'bangkokpost.com': 'Bangkok Post',
  'jakartapost.com': 'The Jakarta Post',
  'batimes.com.ar': 'Buenos Aires Times',
  'folha.uol.com.br': 'Folha de S.Paulo',
  'globo.com': 'Globo',
  'g1.globo.com': 'G1',
  'clarin.com': 'Clarín',
  'eluniversal.com.mx': 'El Universal',
  'elpais.com': 'El País',
  'infobae.com': 'Infobae',
  'mg.co.za': 'Mail & Guardian',
  'news24.com': 'News24',
  'premiumtimesng.com': 'Premium Times',
  'punchng.com': 'Punch',
  'nation.africa': 'Nation',
  'theeastafrican.co.ke': 'The EastAfrican',
  'thestar.co.ke': 'The Star (Kenya)',
};

const FEED_BY_DOMAIN = new Map<string, Outlet>(
  [...NEWS_FEEDS, ...TV_FEEDS].map((f) => [f.outlet.domain, f.outlet]),
);

/**
 * Resolves an arbitrary domain to an Outlet. Domains we have no ownership
 * record for become their own owner, which is stated in the UI so a reader
 * knows the independence check for that outlet rests on the domain alone.
 */
export function resolveOutlet(rawDomain: string, country: string | null = null): Outlet {
  const domain = rawDomain.replace(/^www\./, '').toLowerCase();
  const known = FEED_BY_DOMAIN.get(domain);
  if (known) return known;

  // Try the registrable domain too, so subdomains inherit their parent's owner.
  const parts = domain.split('.');
  const parent = parts.length > 2 ? parts.slice(-2).join('.') : domain;
  const owner = OWNERSHIP[domain] ?? OWNERSHIP[parent] ?? null;

  return {
    domain,
    // An outlet with no entry is shown as its domain, which is true and can be
    // looked up. A name guessed from it is neither.
    name: NAMES[domain] ?? NAMES[parent] ?? domain,
    owner: owner ?? `domain:${domain}`,
    country,
  };
}

/** True when the ownership group is a guess derived from the domain. */
export const isOwnerInferred = (outlet: Outlet): boolean => outlet.owner.startsWith('domain:');
