import type { Language, Outlet } from '../types';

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
  /** Seconds between polls, where the usual three minutes is oftener than it needs. */
  every?: number;
  /**
   * Which of its reports to keep, for an outlet that runs much besides world
   * news. `subject`: those about one of the subjects readers can filter by, which
   * leaves out sport and celebrities. `place`: those that also name a country.
   * `good`: those that count as good news, which is all that is wanted of sport.
   * `any`: all of its news, for a place so small that hardly anybody else has any.
   */
  only?: 'subject' | 'place' | 'good' | 'any';
  /**
   * Set for a paper that covers little but its own country. A report of its
   * that names none is then about that one: "PM launches textbook scheme". A
   * country's code is given where that is not the outlet's own: BBC Jersey.
   */
  home?: true | string;
  /** Set where it is not in English, so that its reports are translated first. */
  language?: Language;
  /** How many days old a report may be and still be translated, where the usual one or four is too few. */
  days?: number;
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
 *   - Al Arabiya, Arab News, The New Arab, The Times of Israel, The Jordan
 *     Times, Ahram, Daily Sabah and others refuse automated readers with a 403.
 *     The README lists them.
 *   - Dawn, The Korea Herald, the Philippine Inquirer, Business Recorder and
 *     IranWire answer anyone but
 *     Cloudflare, which is where this runs.
 *   - CNN, The Peninsula, Rudaw, Nation and The Jakarta Post publish no feed.
 * Adding an outlet means adding one entry here plus a probe in the harness.
 */
const MAIN_FEEDS: FeedDef[] = [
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
  { id: 'lemonde-en', url: 'https://www.lemonde.fr/en/international/rss_full.xml', outlet: O('lemonde.fr', 'Le Monde', 'Groupe Le Monde', 'FR'), sourceType: 'news' },
  { id: 'kyiv-independent', url: 'https://kyivindependent.com/news-archive/rss/', outlet: O('kyivindependent.com', 'The Kyiv Independent', 'The Kyiv Independent', 'UA'), sourceType: 'news' },
  { id: 'cna-asia', url: 'https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6511', outlet: O('channelnewsasia.com', 'CNA', 'Mediacorp', 'SG'), sourceType: 'news' },
  { id: 'hindu-world', url: 'https://www.thehindu.com/news/international/feeder/default.rss', outlet: O('thehindu.com', 'The Hindu', 'The Hindu Group', 'IN'), sourceType: 'news' },
  { id: 'toi-world', url: 'https://timesofindia.indiatimes.com/rssfeeds/296589292.cms', outlet: O('timesofindia.indiatimes.com', 'The Times of India', 'Times Group', 'IN'), sourceType: 'news' },
  { id: 'japantimes', url: 'https://www.japantimes.co.jp/feed/', outlet: O('japantimes.co.jp', 'The Japan Times', 'The Japan Times', 'JP'), sourceType: 'news' },
  { id: 'yonhap', url: 'https://en.yna.co.kr/RSS/news.xml', outlet: O('yna.co.kr', 'Yonhap', 'Yonhap News Agency', 'KR'), sourceType: 'news' },
  { id: 'abc-au', url: 'https://www.abc.net.au/news/feed/51120/rss.xml', outlet: O('abc.net.au', 'ABC Australia', 'Australian Broadcasting Corporation', 'AU'), sourceType: 'news' },
  { id: 'globalnews-ca', url: 'https://globalnews.ca/world/feed/', outlet: O('globalnews.ca', 'Global News', 'Corus Entertainment', 'CA'), sourceType: 'news' },
  { id: 'middleeasteye', url: 'https://www.middleeasteye.net/rss', outlet: O('middleeasteye.net', 'Middle East Eye', 'Middle East Eye', 'GB'), sourceType: 'news' },
  { id: 'premiumtimes-ng', url: 'https://www.premiumtimesng.com/feed', outlet: O('premiumtimesng.com', 'Premium Times', 'Premium Times', 'NG'), sourceType: 'news' },
  { id: 'dailymaverick', url: 'https://www.dailymaverick.co.za/dmrss/', outlet: O('dailymaverick.co.za', 'Daily Maverick', 'Daily Maverick', 'ZA'), sourceType: 'news' },
  { id: 'mercopress', url: 'https://en.mercopress.com/rss/', outlet: O('mercopress.com', 'MercoPress', 'MercoPress', 'UY'), sourceType: 'news' },
];

const wide = (id: string, url: string, outlet: Outlet): FeedDef => ({ id, url, outlet, sourceType: 'news', every: 300, only: 'subject' });
const slow = (id: string, url: string, outlet: Outlet): FeedDef => ({ ...wide(id, url, outlet), every: 1800 });
const feat = (id: string, url: string, outlet: Outlet): FeedDef => ({ ...slow(id, url, outlet), only: 'good' });
const local = (id: string, url: string, outlet: Outlet): FeedDef => ({ ...wide(id, url, outlet), every: 900, only: 'place' });
const more = (id: string, url: string, outlet: Outlet): FeedDef => ({ ...slow(id, url, outlet), only: 'place' });
const home = (id: string, url: string, outlet: Outlet): FeedDef => ({ ...more(id, url, outlet), home: true });

/**
 * One feed from each of the larger outlets that cover the world, or their whole
 * region, from somewhere. An owner is named only where it is known; an outlet
 * that is its own owner, or whose owner could not be established, has its own name.
 */
const WORLD_FEEDS: FeedDef[] = [  // The Gulf and the Middle East
  wide('aawsat', 'https://english.aawsat.com/feed', O('aawsat.com', 'Asharq Al-Awsat', 'Saudi Research and Media Group', 'SA')),
  wide('thenational', 'https://www.thenationalnews.com/arc/outboundfeeds/rss/?outputType=xml', O('thenationalnews.com', 'The National', 'International Media Investments', 'AE')),
  wide('gulfnews', 'https://gulfnews.com/stories.rss', O('gulfnews.com', 'Gulf News', 'Al Nisr Publishing', 'AE')),
  wide('khaleejtimes', 'https://www.khaleejtimes.com/stories.rss', O('khaleejtimes.com', 'Khaleej Times', 'Galadari Brothers', 'AE')),
  wide('almonitor', 'https://www.al-monitor.com/rss', O('al-monitor.com', 'Al-Monitor', 'Al-Monitor', 'US')),
  wide('iranintl', 'https://www.iranintl.com/en/feed', O('iranintl.com', 'Iran International', 'Volant Media', 'GB')),
  wide('haaretz', 'https://www.haaretz.com/srv/haaretz-latest-headlines', O('haaretz.com', 'Haaretz', 'M. DuMont Schauberg / Schocken', 'IL')),
  wide('jpost', 'https://www.jpost.com/rss/rssfeedsfrontpage.aspx', O('jpost.com', 'The Jerusalem Post', 'Jerusalem Post Group', 'IL')),
  wide('hurriyet', 'https://www.hurriyetdailynews.com/rss/news', O('hurriyetdailynews.com', 'Hürriyet Daily News', 'Demirören Holding', 'TR')),
  // North America
  wide('washpost', 'https://feeds.washingtonpost.com/rss/world', O('washingtonpost.com', 'The Washington Post', 'Nash Holdings', 'US')),
  wide('wsj', 'https://feeds.content.dowjones.io/public/rss/RSSWorldNews', O('wsj.com', 'The Wall Street Journal', 'News Corp', 'US')),
  wide('bloomberg', 'https://www.bloomberg.com/feeds/politics/news.rss', O('bloomberg.com', 'Bloomberg', 'Bloomberg L.P.', 'US')),
  wide('foxnews', 'https://moxie.foxnews.com/google-publisher/world.xml', O('foxnews.com', 'Fox News', 'Fox Corporation', 'US')),
  wide('nbcnews', 'https://feeds.nbcnews.com/nbcnews/public/world', O('nbcnews.com', 'NBC News', 'Comcast', 'US')),
  wide('latimes', 'https://www.latimes.com/world-nation/rss2.0.xml', O('latimes.com', 'Los Angeles Times', 'Nant Capital', 'US')),
  wide('time', 'https://time.com/feed/', O('time.com', 'TIME', 'Time USA', 'US')),
  wide('cbc-world', 'https://www.cbc.ca/webfeed/rss/rss-world', O('cbc.ca', 'CBC News', 'CBC/Radio-Canada', 'CA')),
  wide('globeandmail', 'https://www.theglobeandmail.com/arc/outboundfeeds/rss/category/world/?outputType=xml', O('theglobeandmail.com', 'The Globe and Mail', 'Woodbridge', 'CA')),
  // Europe
  wide('ft-world', 'https://www.ft.com/world?format=rss', O('ft.com', 'Financial Times', 'Nikkei', 'GB')),
  wide('rfi', 'https://www.rfi.fr/en/rss', O('rfi.fr', 'RFI', 'France Medias Monde', 'FR')),
  wide('elpais', 'https://feeds.elpais.com/mrss-s/pages/ep/site/english.elpais.com/portada', O('elpais.com', 'El País', 'PRISA', 'ES')),
  wide('ansa', 'https://www.ansa.it/english/news/english_nr_rss.xml', O('ansa.it', 'ANSA', 'ANSA', 'IT')),
  wide('swissinfo', 'https://cdn.prod.swi-services.ch/rss/eng/rssxml/latest-news/rss', O('swissinfo.ch', 'Swissinfo', 'SRG SSR', 'CH')),
  wide('rte-world', 'https://www.rte.ie/feeds/rss/?index=/news/world/', O('rte.ie', 'RTÉ News', 'RTÉ', 'IE')),
  wide('meduza', 'https://meduza.io/rss/en/all', O('meduza.io', 'Meduza', 'Meduza', 'LV')),
  wide('moscowtimes', 'https://www.themoscowtimes.com/rss/news', O('themoscowtimes.com', 'The Moscow Times', 'The Moscow Times', 'NL')),
  wide('rferl', 'https://www.rferl.org/api/epiqq', O('rferl.org', 'RFE/RL', 'United States Agency for Global Media', 'CZ')),
  wide('kyivpost', 'https://www.kyivpost.com/feed', O('kyivpost.com', 'Kyiv Post', 'Kyiv Post', 'UA')),
  // Asia and the Pacific
  wide('straitstimes', 'https://www.straitstimes.com/news/world/rss.xml', O('straitstimes.com', 'The Straits Times', 'SPH Media', 'SG')),
  wide('ndtv-world', 'https://feeds.feedburner.com/ndtvnews-world-news', O('ndtv.com', 'NDTV', 'Adani Group', 'IN')),
  wide('indianexpress', 'https://indianexpress.com/section/world/feed/', O('indianexpress.com', 'The Indian Express', 'The Indian Express Group', 'IN')),
  wide('diplomat', 'https://thediplomat.com/feed/', O('thediplomat.com', 'The Diplomat', 'The Diplomat', 'US')),
  wide('smh-world', 'https://www.smh.com.au/rss/world.xml', O('smh.com.au', 'The Sydney Morning Herald', 'Nine Entertainment', 'AU')),
  wide('nzherald', 'https://www.nzherald.co.nz/arc/outboundfeeds/rss/section/world/?outputType=xml&_website=nzh', O('nzherald.co.nz', 'The New Zealand Herald', 'NZME', 'NZ')),
  wide('rnz-pacific', 'https://www.rnz.co.nz/rss/pacific.xml', O('rnz.co.nz', 'RNZ', 'Radio New Zealand', 'NZ')),
  // Africa
  wide('africanews', 'https://www.africanews.com/feed/rss', O('africanews.com', 'Africanews', 'Euronews', 'CG')),
  wide('theafricareport', 'https://www.theafricareport.com/feed/', O('theafricareport.com', 'The Africa Report', 'Jeune Afrique Media Group', 'FR')),
  wide('newhumanitarian', 'https://www.thenewhumanitarian.org/rss/all.xml', O('thenewhumanitarian.org', 'The New Humanitarian', 'The New Humanitarian', 'CH')),
  // Asia and the Pacific
  wide('straitstimes-asia', 'https://www.straitstimes.com/news/asia/rss.xml', O('straitstimes.com', 'The Straits Times', 'SPH Media', 'SG')),
  wide('eurasianet', 'https://eurasianet.org/rss', O('eurasianet.org', 'Eurasianet', 'Eurasianet', 'US')),
  wide('asiapacificreport', 'https://asiapacificreport.nz/feed/', O('asiapacificreport.nz', 'Asia Pacific Report', 'Asia Pacific Report', 'NZ')),
  // Africa
  wide('rfi-africa', 'https://www.rfi.fr/en/africa/rss', O('rfi.fr', 'RFI', 'France Medias Monde', 'FR')),
  // Latin America
  wide('latinamericareports', 'https://latinamericareports.com/feed/', O('latinamericareports.com', 'Latin America Reports', 'Latin America Reports', 'CO')),
  wide('mercopress-latam', 'https://en.mercopress.com/rss/latin-america', O('mercopress.com', 'MercoPress', 'MercoPress', 'UY')),
  // Everywhere
  wide('globalvoices', 'https://globalvoices.org/feed/', O('globalvoices.org', 'Global Voices', 'Global Voices', 'NL')),
  wide('dialogueearth', 'https://dialogue.earth/en/feed/', O('dialogue.earth', 'Dialogue Earth', 'Dialogue Earth', 'GB')),
];

/**
 * Where the news is of something achieved: good-news outlets, science, and
 * sport, of which only what counts as good news is kept. A final is reported by
 * every outlet above, but a world record in swimming may be by none.
 */
const ACHIEVEMENT_FEEDS: FeedDef[] = [
  // Good news
  slow('goodnewsnetwork', 'https://www.goodnewsnetwork.org/feed/', O('goodnewsnetwork.org', 'Good News Network', 'Good News Network', 'US')),
  slow('goodgoodgood', 'https://goodgoodgood.co/articles/rss.xml', O('goodgoodgood.co', 'Good Good Good', 'Good Good Good', 'US')),
  slow('optimistdaily', 'https://www.optimistdaily.com/feed/', O('optimistdaily.com', 'The Optimist Daily', 'The Optimist Daily', 'US')),
  slow('cheerful', 'https://reasonstobecheerful.world/feed/', O('reasonstobecheerful.world', 'Reasons to be Cheerful', 'Arbutus Foundation', 'US')),
  slow('betterindia', 'https://www.thebetterindia.com/feed/', O('thebetterindia.com', 'The Better India', 'The Better India', 'IN')),
  // Science, nature and space
  slow('nasa', 'https://www.nasa.gov/news-release/feed/', O('nasa.gov', 'NASA', 'United States Government', 'US')),
  slow('esa', 'https://www.esa.int/rssfeed/TopNews', O('esa.int', 'ESA', 'European Space Agency', 'FR')),
  slow('physorg', 'https://phys.org/rss-feed/breaking/', O('phys.org', 'Phys.org', 'Science X', null)),
  slow('sciencenews', 'https://www.sciencenews.org/feed', O('sciencenews.org', 'Science News', 'Society for Science', 'US')),
  slow('newscientist', 'https://www.newscientist.com/feed/home/', O('newscientist.com', 'New Scientist', 'DMG Media', 'GB')),
  slow('smithsonian', 'https://www.smithsonianmag.com/rss/latest_articles/', O('smithsonianmag.com', 'Smithsonian Magazine', 'Smithsonian Institution', 'US')),
  slow('newatlas', 'https://newatlas.com/index.rss', O('newatlas.com', 'New Atlas', 'New Atlas', 'AU')),
  slow('mongabay', 'https://news.mongabay.com/feed/', O('mongabay.com', 'Mongabay', 'Mongabay', 'US')),
  slow('archaeology', 'https://www.archaeology.org/feed', O('archaeology.org', 'Archaeology Magazine', 'Archaeological Institute of America', 'US')),
  slow('hindu-science', 'https://www.thehindu.com/sci-tech/science/feeder/default.rss', O('thehindu.com', 'The Hindu', 'The Hindu Group', 'IN')),
  slow('bbc-health', 'https://feeds.bbci.co.uk/news/health/rss.xml', O('bbc.co.uk', 'BBC News', 'BBC', 'GB')),
  // Sport
  feat('bbc-sport', 'https://feeds.bbci.co.uk/sport/rss.xml', O('bbc.co.uk', 'BBC News', 'BBC', 'GB')),
  feat('guardian-sport', 'https://www.theguardian.com/uk/sport/rss', O('theguardian.com', 'The Guardian', 'Guardian Media Group', 'GB')),
  feat('espn', 'https://www.espn.com/espn/rss/news', O('espn.com', 'ESPN', 'The Walt Disney Company', 'US')),
  feat('skysports', 'https://www.skysports.com/rss/12040', O('skysports.com', 'Sky Sports', 'Comcast', 'GB')),
  feat('france24-sport', 'https://www.france24.com/en/sport/rss', O('france24.com', 'France 24', 'France Medias Monde', 'FR')),
  feat('cna-sport', 'https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=10296', O('channelnewsasia.com', 'CNA', 'Mediacorp', 'SG')),
  feat('scmp-sport', 'https://www.scmp.com/rss/95/feed', O('scmp.com', 'South China Morning Post', 'Alibaba Group', 'HK')),
  feat('abc-au-sport', 'https://www.abc.net.au/news/feed/45924/rss.xml', O('abc.net.au', 'ABC Australia', 'Australian Broadcasting Corporation', 'AU')),
  feat('cricinfo', 'https://www.espncricinfo.com/rss/content/story/feeds/0.xml', O('espncricinfo.com', 'ESPNcricinfo', 'The Walt Disney Company', 'IN')),
  feat('swimswam', 'https://swimswam.com/feed/', O('swimswam.com', 'SwimSwam', 'SwimSwam', 'US')),
  feat('athleticsweekly', 'https://athleticsweekly.com/feed/', O('athleticsweekly.com', 'Athletics Weekly', 'Athletics Weekly', 'GB')),
  feat('chessbase', 'https://chessbase.com/feed', O('chessbase.com', 'ChessBase', 'ChessBase', 'DE')),
];

/**
 * National outlets, for the many countries the outlets above seldom report from.
 * A government that owns one is named as its owner, so that readers can see it.
 */
const LOCAL_FEEDS: FeedDef[] = [  // The Gulf and the Middle East
  local('gulftimes', 'https://www.gulf-times.com/rssFeed/0', O('gulf-times.com', 'Gulf Times', 'Gulf Publishing and Printing', 'QA')),
  local('kuwaittimes', 'https://kuwaittimes.com/rssfeed/0/', O('kuwaittimes.com', 'Kuwait Times', 'Kuwait Times', 'KW')),
  local('saudigazette', 'https://saudigazette.com.sa/rssFeed/0', O('saudigazette.com.sa', 'Saudi Gazette', 'Okaz Organization', 'SA')),
  local('timesofoman', 'https://timesofoman.com/feed', O('timesofoman.com', 'Times of Oman', 'Muscat Media Group', 'OM')),
  local('newsofbahrain', 'https://www.newsofbahrain.com/rss/en.xml', O('newsofbahrain.com', 'News of Bahrain', 'News of Bahrain', 'BH')),
  local('jordannews', 'https://www.jordannews.jo/rss', O('jordannews.jo', 'Jordan News', 'Jordan News', 'JO')),
  local('naharnet', 'https://www.naharnet.com/tags/lebanon/en/feed.atom', O('naharnet.com', 'Naharnet', 'Naharnet', 'LB')),
  local('iraqinews', 'https://www.iraqinews.com/feed/', O('iraqinews.com', 'Iraqi News', 'Iraqi News', 'IQ')),
  local('enabbaladi', 'https://english.enabbaladi.net/feed/', O('enabbaladi.net', 'Enab Baladi', 'Enab Baladi', 'SY')),
  local('turkishminute', 'https://www.turkishminute.com/feed/', O('turkishminute.com', 'Turkish Minute', 'Turkish Minute', 'TR')),
  local('dailynewsegypt', 'https://dailynewsegypt.com/feed/', O('dailynewsegypt.com', 'Daily News Egypt', 'Daily News Egypt', 'EG')),
  local('egyptindependent', 'https://www.egyptindependent.com/feed/', O('egyptindependent.com', 'Egypt Independent', 'Al-Masry Al-Youm', 'EG')),
  local('libyaherald', 'https://libyaherald.com/feed/', O('libyaherald.com', 'Libya Herald', 'Libya Herald', 'LY')),
  local('hespress', 'https://en.hespress.com/feed', O('hespress.com', 'Hespress', 'Hespress', 'MA')),
  // Africa
  local('standardke', 'https://www.standardmedia.co.ke/rss/headlines.php', O('standardmedia.co.ke', 'The Standard (Kenya)', 'Standard Group', 'KE')),
  local('capitalfm', 'https://capitalfm.africa/news/feed/', O('capitalfm.africa', 'Capital FM', 'Capital Group', 'KE')),
  local('citizen-tz', 'https://www.thecitizen.co.tz/tanzania/rss.xml', O('thecitizen.co.tz', 'The Citizen', 'Nation Media Group', 'TZ')),
  local('ktpress', 'https://www.ktpress.rw/feed/', O('ktpress.rw', 'KT Press', 'Kigali Today', 'RW')),
  local('reporterethiopia', 'https://www.thereporterethiopia.com/feed/', O('thereporterethiopia.com', 'The Reporter', 'Media and Communications Center', 'ET')),
  local('garowe', 'https://www.garoweonline.com/feed/en', O('garoweonline.com', 'Garowe Online', 'Garowe Online', 'SO')),
  local('dabanga', 'https://www.dabangasudan.org/en/all-news/feed', O('dabangasudan.org', 'Radio Dabanga', 'Radio Dabanga', 'SD')),
  local('radiotamazuj', 'https://www.radiotamazuj.org/en/feed', O('radiotamazuj.org', 'Radio Tamazuj', 'Radio Tamazuj', 'SS')),
  local('eyeradio', 'https://eyeradio.org/feed/', O('eyeradio.org', 'Eye Radio', 'Eye Radio', 'SS')),
  local('punch', 'https://rss.punchng.com/v1/category/latest_news', O('punchng.com', 'Punch', 'Punch Nigeria', 'NG')),
  local('vanguard', 'https://www.vanguardngr.com/feed/', O('vanguardngr.com', 'Vanguard', 'Vanguard Media', 'NG')),
  local('channelstv', 'https://www.channelstv.com/feed/', O('channelstv.com', 'Channels Television', 'Channels Media Group', 'NG')),
  local('myjoyonline', 'https://www.myjoyonline.com/feed/', O('myjoyonline.com', 'MyJoyOnline', 'Multimedia Group', 'GH')),
  local('frontpageafrica', 'https://frontpageafricaonline.com/feed/', O('frontpageafricaonline.com', 'FrontPage Africa', 'FrontPage Africa', 'LR')),
  local('iol', 'https://iol.co.za/rss/', O('iol.co.za', 'IOL', 'Sekunjalo', 'ZA')),
  local('newzimbabwe', 'https://www.newzimbabwe.com/feed/', O('newzimbabwe.com', 'New Zimbabwe', 'New Zimbabwe', 'ZW')),
  local('lusakatimes', 'https://www.lusakatimes.com/feed/', O('lusakatimes.com', 'Lusaka Times', 'Lusaka Times', 'ZM')),
  local('clubofmozambique', 'https://clubofmozambique.com/feed/', O('clubofmozambique.com', 'Club of Mozambique', 'Club of Mozambique', 'MZ')),
  local('namibian', 'https://www.namibian.com.na/feed/', O('namibian.com.na', 'The Namibian', 'Namibia Media Trust', 'NA')),
  // Asia and the Pacific
  local('koreatimes', 'https://feed.koreatimes.co.kr/k/allnews.xml', O('koreatimes.co.kr', 'The Korea Times', 'Hankook Ilbo', 'KR')),
  local('nknews', 'https://www.nknews.org/feed/', O('nknews.org', 'NK News', 'Korea Risk Group', 'KR')),
  local('dailynk', 'https://www.dailynk.com/english/feed/', O('dailynk.com', 'Daily NK', 'Daily NK', 'KR')),
  local('mainichi', 'https://mainichi.jp/rss/etc/english_latest.rss', O('mainichi.jp', 'The Mainichi', 'Mainichi Newspapers', 'JP')),
  local('focustaiwan', 'https://feeds.feedburner.com/rsscna/engnews', O('focustaiwan.tw', 'Focus Taiwan', 'Central News Agency', 'TW')),
  local('hkfp', 'https://hongkongfp.com/feed/', O('hongkongfp.com', 'Hong Kong Free Press', 'Hong Kong Free Press', 'HK')),
  local('rappler', 'https://www.rappler.com/feed/', O('rappler.com', 'Rappler', 'Rappler', 'PH')),
  local('philstar', 'https://www.philstar.com/rss/headlines', O('philstar.com', 'The Philippine Star', 'PhilStar Media Group', 'PH')),
  local('vnexpress', 'https://e.vnexpress.net/rss/news.rss', O('vnexpress.net', 'VnExpress', 'FPT', 'VN')),
  local('bangkokpost', 'https://www.bangkokpost.com/rss/data/topstories.xml', O('bangkokpost.com', 'Bangkok Post', 'Post Publishing', 'TH')),
  local('malaymail', 'https://www.malaymail.com/feed/rss/malaysia', O('malaymail.com', 'Malay Mail', 'Malay Mail', 'MY')),
  local('antara', 'https://en.antaranews.com/rss/news.xml', O('antaranews.com', 'Antara', 'Indonesian Government', 'ID')),
  local('phnompenhpost', 'https://phnompenhpost.com/feed/', O('phnompenhpost.com', 'The Phnom Penh Post', 'The Phnom Penh Post', 'KH')),
  local('laotiantimes', 'https://laotiantimes.com/feed/', O('laotiantimes.com', 'The Laotian Times', 'The Laotian Times', 'LA')),
  local('irrawaddy', 'https://www.irrawaddy.com/feed', O('irrawaddy.com', 'The Irrawaddy', 'The Irrawaddy', 'MM')),
  local('dvb', 'https://english.dvb.no/feed/', O('dvb.no', 'DVB', 'Democratic Voice of Burma', 'MM')),
  local('adaderana', 'https://adaderana.lk/rss.xml', O('adaderana.lk', 'Ada Derana', 'Ada Derana', 'LK')),
  local('onlinekhabar', 'https://english.onlinekhabar.com/feed', O('onlinekhabar.com', 'Onlinekhabar', 'Onlinekhabar', 'NP')),
  local('tribunepk', 'https://tribune.com.pk/feed/home', O('tribune.com.pk', 'The Express Tribune', 'Express Media Group', 'PK')),
  local('geo', 'https://www.geo.tv/rss/1/1', O('geo.tv', 'Geo News', 'Jang Media Group', 'PK')),
  local('khaama', 'https://www.khaama.com/feed/', O('khaama.com', 'Khaama Press', 'Khaama Press', 'AF')),
  local('amutv', 'https://amu.tv/feed/', O('amu.tv', 'Amu TV', 'Amu TV', 'AF')),
  local('postcourier', 'https://www.postcourier.com.pg/feed/', O('postcourier.com.pg', 'Post-Courier', 'News Corp', 'PG')),
  // Central Asia and the Caucasus
  local('astanatimes', 'https://astanatimes.com/feed/', O('astanatimes.com', 'The Astana Times', 'The Astana Times', 'KZ')),
  local('timesca', 'https://timesca.com/feed/', O('timesca.com', 'The Times of Central Asia', 'The Times of Central Asia', 'KZ')),
  local('kunuz', 'https://kun.uz/news/rss?lang=en', O('kun.uz', 'Kun.uz', 'Kun.uz', 'UZ')),
  local('gazetauz', 'https://www.gazeta.uz/en/rss/', O('gazeta.uz', 'Gazeta.uz', 'Gazeta.uz', 'UZ')),
  local('asiaplus', 'https://asiaplus.news/en/feed/', O('asiaplus.news', 'Asia-Plus', 'Asia-Plus', 'TJ')),
  local('ocmedia', 'https://oc-media.org/feed/', O('oc-media.org', 'OC Media', 'OC Media', 'GE')),
  local('civilge', 'https://civil.ge/feed', O('civil.ge', 'Civil Georgia', 'Civil Georgia', 'GE')),
  local('hetq', 'https://hetq.am/en/rss', O('hetq.am', 'Hetq', 'Hetq', 'AM')),
  // Europe
  local('notespoland', 'https://notesfrompoland.com/feed/', O('notesfrompoland.com', 'Notes from Poland', 'Notes from Poland', 'PL')),
  local('balkaninsight', 'https://balkaninsight.com/feed/', O('balkaninsight.com', 'Balkan Insight', 'Balkan Investigative Reporting Network', 'BA')),
  local('romaniainsider', 'https://www.romania-insider.com/feed', O('romania-insider.com', 'Romania Insider', 'Romania Insider', 'RO')),
  local('moldovalive', 'https://moldovalive.md/feed/', O('moldovalive.md', 'Moldova Live', 'Moldova Live', 'MD')),
  local('err', 'https://news.err.ee/rss', O('err.ee', 'ERR News', 'ERR', 'EE')),
  local('lrt', 'https://www.lrt.lt/en/news-in-english?rss', O('lrt.lt', 'LRT English', 'LRT', 'LT')),
  local('yle', 'https://yle.fi/rss/news', O('yle.fi', 'Yle News', 'Yle', 'FI')),
  local('cphpost', 'https://cphpost.dk/feed/', O('cphpost.dk', 'The Copenhagen Post', 'The Copenhagen Post', 'DK')),
  local('icelandreview', 'https://www.icelandreview.com/feed/', O('icelandreview.com', 'Iceland Review', 'Iceland Review', 'IS')),
  local('dutchnews', 'https://www.dutchnews.nl/feed/', O('dutchnews.nl', 'DutchNews', 'DutchNews', 'NL')),
  local('hungarytoday', 'https://hungarytoday.hu/feed/', O('hungarytoday.hu', 'Hungary Today', 'Hungary Today', 'HU')),
  local('greekreporter', 'https://greekreporter.com/feed/', O('greekreporter.com', 'Greek Reporter', 'Greek Reporter', 'GR')),
  local('portugalnews', 'https://www.theportugalnews.com/rss', O('theportugalnews.com', 'The Portugal News', 'The Portugal News', 'PT')),
  // Latin America and the Caribbean
  local('batimes', 'https://www.batimes.com.ar/feed', O('batimes.com.ar', 'Buenos Aires Times', 'Grupo Perfil', 'AR')),
  local('baherald', 'https://buenosairesherald.com/feed', O('buenosairesherald.com', 'Buenos Aires Herald', 'Buenos Aires Herald', 'AR')),
  local('agenciabrasil', 'https://agenciabrasil.ebc.com.br/en/rss/ultimasnoticias/feed.xml', O('agenciabrasil.ebc.com.br', 'Agência Brasil', 'Brazilian Government', 'BR')),
  local('riotimes', 'https://www.riotimesonline.com/feed/', O('riotimesonline.com', 'The Rio Times', 'The Rio Times', 'BR')),
  local('mexiconews', 'https://mexiconewsdaily.com/feed/', O('mexiconewsdaily.com', 'Mexico News Daily', 'Mexico News Daily', 'MX')),
  local('andina', 'https://andina.pe/ingles/rss.aspx', O('andina.pe', 'Andina', 'Peruvian Government', 'PE')),
  local('colombiareports', 'https://colombiareports.com/feed/', O('colombiareports.com', 'Colombia Reports', 'Colombia Reports', 'CO')),
  local('caracaschronicles', 'https://www.caracaschronicles.com/feed/', O('caracaschronicles.com', 'Caracas Chronicles', 'Caracas Chronicles', 'VE')),
  local('ticotimes', 'https://ticotimes.net/feed', O('ticotimes.net', 'The Tico Times', 'The Tico Times', 'CR')),
  local('insightcrime', 'https://insightcrime.org/feed/', O('insightcrime.org', 'InSight Crime', 'InSight Crime', 'US')),
  local('havanatimes', 'https://havanatimes.org/feed/', O('havanatimes.org', 'Havana Times', 'Havana Times', 'CU')),
  local('haitiantimes', 'https://haitiantimes.com/feed/', O('haitiantimes.com', 'The Haitian Times', 'The Haitian Times', 'HT')),
  local('jamaicaobserver', 'https://www.jamaicaobserver.com/feed/', O('jamaicaobserver.com', 'Jamaica Observer', 'Jamaica Observer', 'JM')),
];

/**
 * More of them, so that no part of a continent is told of only when something
 * terrible happens there. `home` ones seldom name their own country, because
 * their readers live in it: see `home` in FeedDef.
 */
const MORE_LOCAL_FEEDS: FeedDef[] = [
  // East Asia
  more('cgtn-china', 'https://www.cgtn.com/subscribe/rss/section/china.xml', O('cgtn.com', 'CGTN', 'Chinese Government', 'CN')),
  more('sixthtone', 'https://www.sixthtone.com/rss', O('sixthtone.com', 'Sixth Tone', 'Shanghai United Media Group', 'CN')),
  more('rthk', 'https://rthk.hk/rthk/news/rss/e_expressnews_elocal.xml', O('rthk.hk', 'RTHK', 'Hong Kong Government', 'HK')),
  home('macaudaily', 'https://macaudailytimes.com.mo/feed', O('macaudailytimes.com.mo', 'Macau Daily Times', 'Macau Daily Times', 'MO')),
  more('taipeitimes', 'https://www.taipeitimes.com/xml/index.rss', O('taipeitimes.com', 'Taipei Times', 'Liberty Times Group', 'TW')),
  home('newsmn', 'https://news.mn/en/feed/', O('news.mn', 'News.mn', 'News.mn', 'MN')),
  more('japanforward', 'https://japan-forward.com/feed/', O('japan-forward.com', 'Japan Forward', 'Sankei Shimbun', 'JP')),
  // Southeast Asia
  more('nst', 'https://www.nst.com.my/feed', O('nst.com.my', 'New Straits Times', 'Media Prima', 'MY')),
  more('fmt', 'https://www.freemalaysiatoday.com/feed/', O('freemalaysiatoday.com', 'Free Malaysia Today', 'Free Malaysia Today', 'MY')),
  home('straitstimes-sg', 'https://www.straitstimes.com/news/singapore/rss.xml', O('straitstimes.com', 'The Straits Times', 'SPH Media', 'SG')),
  more('gmanews', 'https://data.gmanetwork.com/gno/rss/news/feed.xml', O('gmanetwork.com', 'GMA News', 'GMA Network', 'PH')),
  more('manilabulletin', 'https://mb.com.ph/rss/news', O('mb.com.ph', 'Manila Bulletin', 'Manila Bulletin', 'PH')),
  more('vietnamplus', 'https://en.vietnamplus.vn/rss/home.rss', O('vietnamplus.vn', 'VietnamPlus', 'Vietnamese Government', 'VN')),
  more('tuoitre', 'https://tuoitrenews.vn/rss', O('tuoitrenews.vn', 'Tuoi Tre News', 'Tuoi Tre', 'VN')),
  home('camboja', 'https://cambojanews.com/feed/', O('cambojanews.com', 'CamboJA News', 'Cambodian Journalists Alliance', 'KH')),
  home('khaosod', 'https://www.khaosodenglish.com/feed/', O('khaosodenglish.com', 'Khaosod English', 'Matichon Group', 'TH')),
  more('thaiger', 'https://thethaiger.com/feed', O('thethaiger.com', 'The Thaiger', 'The Thaiger', 'TH')),
  home('myanmarnow', 'https://myanmar-now.org/en/feed/', O('myanmar-now.org', 'Myanmar Now', 'Myanmar Now', 'MM')),
  home('tatoli', 'https://en.tatoli.tl/feed/', O('tatoli.tl', 'Tatoli', 'Timor-Leste Government', 'TL')),
  // South Asia
  home('prothomalo', 'https://en.prothomalo.com/feed', O('prothomalo.com', 'Prothom Alo', 'Transcom Group', 'BD')),
  more('hindustantimes', 'https://www.hindustantimes.com/feeds/rss/india-news/rssfeed.xml', O('hindustantimes.com', 'Hindustan Times', 'HT Media', 'IN')),
  more('indiatoday', 'https://www.indiatoday.in/rss/1206578', O('indiatoday.in', 'India Today', 'Living Media', 'IN')),
  more('hindu-india', 'https://www.thehindu.com/news/national/feeder/default.rss', O('thehindu.com', 'The Hindu', 'The Hindu Group', 'IN')),
  more('arynews', 'https://arynews.tv/feed/', O('arynews.tv', 'ARY News', 'ARY Digital Network', 'PK')),
  home('economynext', 'https://economynext.com/feed/', O('economynext.com', 'EconomyNext', 'EconomyNext', 'LK')),
  home('nepalnews', 'https://english.nepalnews.com/feed', O('nepalnews.com', 'Nepal News', 'Nepal News', 'NP')),
  home('nepalitimes', 'https://nepalitimes.com/feed', O('nepalitimes.com', 'Nepali Times', 'Himalmedia', 'NP')),
  home('bbs-bhutan', 'https://www.bbs.bt/feed/', O('bbs.bt', 'BBS', 'Bhutan Broadcasting Service', 'BT')),
  home('thebhutanese', 'https://thebhutanese.bt/feed/', O('thebhutanese.bt', 'The Bhutanese', 'The Bhutanese', 'BT')),
  home('corporatemaldives', 'https://corporatemaldives.com/feed/', O('corporatemaldives.com', 'Corporate Maldives', 'Corporate Maldives', 'MV')),
  // Central Asia and the Caucasus
  home('24kg', 'https://24.kg/english/rss/', O('24.kg', '24.kg', '24.kg', 'KG')),
  more('akipress', 'https://akipress.com/rss/', O('akipress.com', 'AKIpress', 'AKIpress', 'KG')),
  more('trend', 'https://en.trend.az/rss', O('trend.az', 'Trend', 'Trend News Agency', 'AZ')),
  more('jamnews', 'https://jam-news.net/feed/', O('jam-news.net', 'JAMnews', 'JAMnews', 'GE')),
  more('newsam', 'https://news.am/eng/rss/', O('news.am', 'News.am', 'News.am', 'AM')),
  // The Middle East
  more('arabtimes', 'https://www.arabtimesonline.com/rssfeed/0/', O('arabtimesonline.com', 'Arab Times', 'Arab Times', 'KW')),
  more('dohanews', 'https://dohanews.co/feed/', O('dohanews.co', 'Doha News', 'Doha News', 'QA')),
  more('qatartribune', 'https://www.qatar-tribune.com/rssFeed/0', O('qatar-tribune.com', 'Qatar Tribune', 'Qatar Tribune', 'QA')),
  home('cyprusmail', 'https://cyprus-mail.com/feed/', O('cyprus-mail.com', 'Cyprus Mail', 'Cyprus Mail', 'CY')),
  more('incyprus', 'https://in-cyprus.philenews.com/feed/', O('in-cyprus.philenews.com', 'in-cyprus', 'Phileleftheros Group', 'CY')),
  // Northern and western Europe
  home('newsinenglish-no', 'https://www.newsinenglish.no/feed/', O('newsinenglish.no', 'News in English', 'News in English', 'NO')),
  more('thelocal-no', 'https://feeds.thelocal.com/rss/no', O('thelocal.com', 'The Local', 'The Local', 'SE')),
  more('thelocal-se', 'https://feeds.thelocal.com/rss/se', O('thelocal.com', 'The Local', 'The Local', 'SE')),
  more('thelocal-de', 'https://feeds.thelocal.com/rss/de', O('thelocal.com', 'The Local', 'The Local', 'SE')),
  more('thelocal-at', 'https://feeds.thelocal.com/rss/at', O('thelocal.com', 'The Local', 'The Local', 'SE')),
  more('thelocal-it', 'https://feeds.thelocal.com/rss/it', O('thelocal.com', 'The Local', 'The Local', 'SE')),
  more('thelocal-es', 'https://feeds.thelocal.com/rss/es', O('thelocal.com', 'The Local', 'The Local', 'SE')),
  more('thelocal-fr', 'https://feeds.thelocal.com/rss/fr', O('thelocal.com', 'The Local', 'The Local', 'SE')),
  home('grapevine', 'https://grapevine.is/feed/', O('grapevine.is', 'The Reykjavík Grapevine', 'The Reykjavík Grapevine', 'IS')),
  home('localfo', 'https://local.fo/feed/', O('local.fo', 'Local.fo', 'Local.fo', 'FO')),
  more('polarjournal', 'https://polarjournal.net/feed/', O('polarjournal.net', 'Polar Journal', 'Polar Journal', 'CH')),
  home('thejournal-ie', 'https://www.thejournal.ie/feed/', O('thejournal.ie', 'The Journal', 'The Journal', 'IE')),
  more('luxtimes', 'https://www.luxtimes.lu/rss', O('luxtimes.lu', 'Luxembourg Times', 'Mediahuis', 'LU')),
  more('rtltoday', 'https://today.rtl.lu/rss/news', O('today.rtl.lu', 'RTL Today', 'RTL Luxembourg', 'LU')),
  // Southern Europe
  more('olivepress', 'https://www.theolivepress.es/feed/', O('theolivepress.es', 'The Olive Press', 'The Olive Press', 'ES')),
  home('surinenglish', 'https://www.surinenglish.com/rss/2.0/portada', O('surinenglish.com', 'SUR in English', 'Vocento', 'ES')),
  home('timesofmalta', 'https://timesofmalta.com/rss', O('timesofmalta.com', 'Times of Malta', 'Allied Newspapers', 'MT')),
  home('vaticannews', 'https://www.vaticannews.va/en.rss.xml', O('vaticannews.va', 'Vatican News', 'Holy See', 'VA')),
  home('keeptalkinggreece', 'https://www.keeptalkinggreece.com/feed/', O('keeptalkinggreece.com', 'Keep Talking Greece', 'Keep Talking Greece', 'GR')),
  // Central and eastern Europe
  more('radioprague', 'https://english.radio.cz/rcz-rss/en', O('english.radio.cz', 'Radio Prague International', 'Czech Radio', 'CZ')),
  home('praguemorning', 'https://praguemorning.cz/feed/', O('praguemorning.cz', 'Prague Morning', 'Prague Morning', 'CZ')),
  home('spectator-sk', 'https://spectator.sme.sk/rss', O('spectator.sme.sk', 'The Slovak Spectator', 'Petit Press', 'SK')),
  more('dailynewshungary', 'https://dailynewshungary.com/feed/', O('dailynewshungary.com', 'Daily News Hungary', 'Daily News Hungary', 'HU')),
  home('lsm', 'https://eng.lsm.lv/rss/', O('eng.lsm.lv', 'LSM', 'Latvian Public Media', 'LV')),
  home('reform-by', 'https://reform.news/en/feed', O('reform.news', 'Reform.news', 'Reform.news', 'BY')),
  more('novinite', 'https://www.novinite.com/services/news_rdf.php', O('novinite.com', 'Novinite', 'Novinite', 'BG')),
  more('sofiaglobe', 'https://sofiaglobe.com/feed/', O('sofiaglobe.com', 'The Sofia Globe', 'The Sofia Globe', 'BG')),
  home('croatiaweek', 'https://www.croatiaweek.com/feed/', O('croatiaweek.com', 'Croatia Week', 'Croatia Week', 'HR')),
  more('totalcroatia', 'https://total-croatia-news.com/feed/', O('total-croatia-news.com', 'Total Croatia News', 'Total Croatia News', 'HR')),
  home('serbianmonitor', 'https://www.serbianmonitor.com/en/feed/', O('serbianmonitor.com', 'Serbian Monitor', 'Serbian Monitor', 'RS')),
  home('sarajevotimes', 'https://sarajevotimes.com/feed/', O('sarajevotimes.com', 'Sarajevo Times', 'Sarajevo Times', 'BA')),
  home('montenegrobusiness', 'https://montenegrobusiness.eu/feed/', O('montenegrobusiness.eu', 'Montenegro Business', 'Montenegro Business', 'ME')),
  more('metamk', 'https://meta.mk/en/feed/', O('meta.mk', 'Meta.mk', 'Metamorphosis Foundation', 'MK')),
  home('republika-mk', 'https://english.republika.mk/feed/', O('english.republika.mk', 'Republika', 'Republika', 'MK')),
  home('tiranatimes', 'https://www.tiranatimes.com/feed/', O('tiranatimes.com', 'Tirana Times', 'Tirana Times', 'AL')),
  home('ata', 'https://en.ata.gov.al/feed/', O('ata.gov.al', 'Albanian Telegraphic Agency', 'Albanian Government', 'AL')),
  // North Africa
  home('echorouk-en', 'https://www.echoroukonline.com/english/feed', O('echoroukonline.com', 'Echorouk', 'Echorouk', 'DZ')),
  more('northafricapost', 'https://northafricapost.com/feed', O('northafricapost.com', 'The North Africa Post', 'The North Africa Post', 'MA')),
  home('yabiladi', 'https://en.yabiladi.com/rss/', O('yabiladi.com', 'Yabiladi', 'Yabiladi', 'MA')),
  home('libyaupdate', 'https://libyaupdate.com/feed/', O('libyaupdate.com', 'Libya Update', 'Libya Update', 'LY')),
  // West and central Africa
  home('mimimefo', 'https://mimimefoinfos.com/feed/', O('mimimefoinfos.com', 'Mimi Mefo Info', 'Mimi Mefo Info', 'CM')),
  home('cameroonnews', 'https://cameroonnewsagency.com/feed/', O('cameroonnewsagency.com', 'Cameroon News Agency', 'Cameroon News Agency', 'CM')),
  home('kerrfatou', 'https://kerrfatou.com/feed/', O('kerrfatou.com', 'Kerr Fatou', 'Kerr Fatou', 'GM')),
  home('alkamba', 'https://alkambatimes.com/feed/', O('alkambatimes.com', 'The Alkamba Times', 'The Alkamba Times', 'GM')),
  home('sierraloaded', 'https://sierraloaded.sl/feed/', O('sierraloaded.sl', 'Sierraloaded', 'Sierraloaded', 'SL')),
  home('sltelegraph', 'https://www.thesierraleonetelegraph.com/feed/', O('thesierraleonetelegraph.com', 'The Sierra Leone Telegraph', 'The Sierra Leone Telegraph', 'SL')),
  more('westafricaweekly', 'https://westafricaweekly.com/feed/', O('westafricaweekly.com', 'West Africa Weekly', 'West Africa Weekly', 'NG')),
  // East Africa
  home('sosmedias', 'https://www.sosmediasburundi.org/en/feed/', O('sosmediasburundi.org', 'SOS Médias Burundi', 'SOS Médias Burundi', 'BI')),
  home('shabait', 'https://shabait.com/feed/', O('shabait.com', 'Shabait', 'Eritrean Government', 'ER')),
  more('horndiplomat', 'https://www.horndiplomat.com/feed/', O('horndiplomat.com', 'Horn Diplomat', 'Horn Diplomat', 'SO')),
  more('somaliguardian', 'https://somaliguardian.com/feed/', O('somaliguardian.com', 'Somali Guardian', 'Somali Guardian', 'SO')),
  home('fana', 'https://www.fanamc.com/english/feed/', O('fanamc.com', 'Fana', 'Ethiopian Government', 'ET')),
  more('birrmetrics', 'https://birrmetrics.com/feed/', O('birrmetrics.com', 'Birr Metrics', 'Birr Metrics', 'ET')),
  home('sudanspost', 'https://www.sudanspost.com/feed/', O('sudanspost.com', 'Sudans Post', 'Sudans Post', 'SS')),
  home('nilepost', 'https://nilepost.co.ug/feed', O('nilepost.co.ug', 'Nile Post', 'Next Media Services', 'UG')),
  home('observer-ug', 'https://observer.ug/feed/', O('observer.ug', 'The Observer (Uganda)', 'The Observer (Uganda)', 'UG')),
  more('kbc', 'https://www.kbc.co.ke/feed/', O('kbc.co.ke', 'KBC', 'Kenyan Government', 'KE')),
  home('thechanzo', 'https://www.thechanzo.com/feed/', O('thechanzo.com', 'The Chanzo', 'The Chanzo', 'TZ')),
  // Southern Africa and the Indian Ocean
  more('citizen-za', 'https://www.citizen.co.za/feed/', O('citizen.co.za', 'The Citizen (South Africa)', 'Caxton', 'ZA')),
  home('thevoicebw', 'https://thevoicebw.com/feed/', O('thevoicebw.com', 'The Voice (Botswana)', 'The Voice (Botswana)', 'BW')),
  home('thereporterls', 'https://www.thereporter.co.ls/feed/', O('thereporter.co.ls', 'The Reporter (Lesotho)', 'The Reporter (Lesotho)', 'LS')),
  home('nyasatimes', 'https://www.nyasatimes.com/feed/', O('nyasatimes.com', 'Nyasa Times', 'Nyasa Times', 'MW')),
  home('mwnation', 'https://mwnation.com/feed/', O('mwnation.com', 'The Nation (Malawi)', 'Nation Publications', 'MW')),
  more('360mozambique', 'https://360mozambique.com/feed/', O('360mozambique.com', '360 Mozambique', '360 Mozambique', 'MZ')),
  home('diggers', 'https://diggers.news/feed/', O('diggers.news', 'News Diggers', 'News Diggers', 'ZM')),
  home('mauritiustimes', 'http://www.mauritiustimes.com/mt/feed/', O('mauritiustimes.com', 'Mauritius Times', 'Mauritius Times', 'MU')),
  // The Pacific
  more('guardian-au', 'https://www.theguardian.com/australia-news/rss', O('theguardian.com', 'The Guardian', 'Guardian Media Group', 'GB')),
  more('stuff', 'https://www.stuff.co.nz/rss', O('stuff.co.nz', 'Stuff', 'Stuff', 'NZ')),
  home('rnz-national', 'https://www.rnz.co.nz/rss/national.xml', O('rnz.co.nz', 'RNZ', 'Radio New Zealand', 'NZ')),
  more('fbcnews', 'https://www.fbcnews.com.fj/feed/', O('fbcnews.com.fj', 'FBC News', 'Fijian Broadcasting Corporation', 'FJ')),
  more('islandsbusiness', 'https://islandsbusiness.com/feed/', O('islandsbusiness.com', 'Islands Business', 'Islands Business', 'FJ')),
  home('samoaglobal', 'https://samoaglobalnews.com/feed/', O('samoaglobalnews.com', 'Samoa Global News', 'Samoa Global News', 'WS')),
  home('kaniva', 'https://www.kanivatonga.co.nz/feed/', O('kanivatonga.co.nz', 'Kaniva Tonga', 'Kaniva Tonga', 'TO')),
  home('matangi', 'https://matangitonga.to/rss.xml', O('matangitonga.to', 'Matangi Tonga', 'Matangi Tonga', 'TO')),
  home('sibc', 'https://www.sibconline.com.sb/feed/', O('sibconline.com.sb', 'SIBC', 'Solomon Islands Broadcasting Corporation', 'SB')),
  home('indepthsolomons', 'https://indepthsolomons.com.sb/feed/', O('indepthsolomons.com.sb', 'In-depth Solomons', 'In-depth Solomons', 'SB')),
  home('dailypost-vu', 'https://www.dailypost.vu/search/?f=rss&t=article&c=news*&l=50&s=start_time&sd=desc', O('dailypost.vu', 'Vanuatu Daily Post', 'Vanuatu Daily Post', 'VU')),
  home('cookislandsnews', 'https://www.cookislandsnews.com/feed/', O('cookislandsnews.com', 'Cook Islands News', 'Cook Islands News', 'CK')),
  more('pacificislandtimes', 'https://www.pacificislandtimes.com/blog-feed.xml', O('pacificislandtimes.com', 'Pacific Island Times', 'Pacific Island Times', 'GU')),
  more('mvariety', 'https://www.mvariety.com/search/?f=rss&t=article&c=news*&l=50&s=start_time&sd=desc', O('mvariety.com', 'Marianas Variety', 'Marianas Variety', 'MP')),
  home('marshallislands', 'https://marshallislandsjournal.com/feed/', O('marshallislandsjournal.com', 'The Marshall Islands Journal', 'The Marshall Islands Journal', 'MH')),
  home('islandtimes-pw', 'https://islandtimes.org/feed/', O('islandtimes.org', 'Island Times', 'Island Times', 'PW')),
  // Canada and Mexico
  home('cbc-canada', 'https://www.cbc.ca/webfeed/rss/rss-canada', O('cbc.ca', 'CBC News', 'CBC/Radio-Canada', 'CA')),
  home('globalnews-canada', 'https://globalnews.ca/canada/feed/', O('globalnews.ca', 'Global News', 'Corus Entertainment', 'CA')),
  more('nationalpost', 'https://nationalpost.com/feed', O('nationalpost.com', 'National Post', 'Postmedia', 'CA')),
  more('thestar-ca', 'https://www.thestar.com/search/?f=rss&t=article&c=news*&l=50&s=start_time&sd=desc', O('thestar.com', 'Toronto Star', 'Torstar', 'CA')),
  more('yucatantimes', 'https://www.theyucatantimes.com/feed/', O('theyucatantimes.com', 'The Yucatan Times', 'The Yucatan Times', 'MX')),
  home('vallartadaily', 'https://vallartadaily.com/feed/', O('vallartadaily.com', 'Vallarta Daily', 'Vallarta Daily', 'MX')),
  // Central America
  more('qcostarica', 'https://qcostarica.com/feed/', O('qcostarica.com', 'Q Costa Rica', 'Q Costa Rica', 'CR')),
  more('newsroompanama', 'https://newsroompanama.com/feed/', O('newsroompanama.com', 'Newsroom Panama', 'Newsroom Panama', 'PA')),
  home('breakingbelize', 'https://www.breakingbelizenews.com/feed/', O('breakingbelizenews.com', 'Breaking Belize News', 'Breaking Belize News', 'BZ')),
  home('amandala', 'https://amandala.com.bz/news/feed/', O('amandala.com.bz', 'Amandala', 'Amandala', 'BZ')),
  // The Caribbean
  home('gleaner', 'https://jamaica-gleaner.com/feed/rss.xml', O('jamaica-gleaner.com', 'The Gleaner', 'RJRGLEANER Communications Group', 'JM')),
  home('dominicantoday', 'https://dominicantoday.com/feed/', O('dominicantoday.com', 'Dominican Today', 'Dominican Today', 'DO')),
  more('sanjuandailystar', 'https://www.sanjuandailystar.com/blog-feed.xml', O('sanjuandailystar.com', 'The San Juan Daily Star', 'The San Juan Daily Star', 'PR')),
  home('nassauguardian', 'https://www.thenassauguardian.com/search/?f=rss&t=article&c=news*&l=25&s=start_time&sd=desc', O('thenassauguardian.com', 'The Nassau Guardian', 'The Nassau Guardian', 'BS')),
  more('ournews-bs', 'https://ournews.bs/feed/', O('ournews.bs', 'Our News Bahamas', 'Our News Bahamas', 'BS')),
  more('magneticmedia', 'https://magneticmediatv.com/feed/', O('magneticmediatv.com', 'Magnetic Media', 'Magnetic Media', 'TC')),
  home('caymancompass', 'https://www.caymancompass.com/feed/', O('caymancompass.com', 'Cayman Compass', 'Compass Media', 'KY')),
  home('bvinews', 'https://bvinews.com/feed/', O('bvinews.com', 'BVI News', 'BVI News', 'VG')),
  home('antiguaobserver', 'https://antiguaobserver.com/feed/', O('antiguaobserver.com', 'Antigua Observer', 'Antigua Observer', 'AG')),
  home('winnfm', 'https://www.winnmediaskn.com/feed/', O('winnmediaskn.com', 'WINN FM', 'WINN FM', 'KN')),
  home('dominicanews', 'https://dominicanewsonline.com/news/feed/', O('dominicanewsonline.com', 'Dominica News Online', 'Dominica News Online', 'DM')),
  home('stluciatimes', 'https://stluciatimes.com/feed/', O('stluciatimes.com', 'St. Lucia Times', 'St. Lucia Times', 'LC')),
  home('iwnsvg', 'https://www.iwnsvg.com/feed/', O('iwnsvg.com', 'iWitness News', 'iWitness News', 'VC')),
  home('nowgrenada', 'https://nowgrenada.com/feed/', O('nowgrenada.com', 'NOW Grenada', 'NOW Grenada', 'GD')),
  home('trinidadexpress', 'https://trinidadexpress.com/search/?f=rss&t=article&c=news*&l=25&s=start_time&sd=desc', O('trinidadexpress.com', 'Trinidad Express', 'One Caribbean Media', 'TT')),
  home('bernews', 'https://bernews.com/feed/', O('bernews.com', 'Bernews', 'Bernews', 'BM')),
  // South America
  home('guyanachronicle', 'https://guyanachronicle.com/feed/', O('guyanachronicle.com', 'Guyana Chronicle', 'Guyanese Government', 'GY')),
  home('kaieteur', 'https://www.kaieteurnewsonline.com/feed/', O('kaieteurnewsonline.com', 'Kaieteur News', 'Kaieteur News', 'GY')),
  home('folha', 'https://feeds.folha.uol.com.br/internacional/en/rss091.xml', O('folha.uol.com.br', 'Folha de S.Paulo', 'Grupo Folha', 'BR')),
  home('cuencahighlife', 'https://cuencahighlife.com/feed/', O('cuencahighlife.com', 'CuencaHighLife', 'CuencaHighLife', 'EC')),
  home('asunciontimes', 'https://asunciontimes.com/feed/', O('asunciontimes.com', 'The Asunción Times', 'The Asunción Times', 'PY')),
  more('mercopress-chile', 'https://en.mercopress.com/rss/chile', O('mercopress.com', 'MercoPress', 'MercoPress', 'UY')),
];

const arabic = (id: string, url: string, outlet: Outlet, only: FeedDef['only'] = 'subject'): FeedDef => ({
  id, url, outlet, sourceType: 'news', every: only === 'place' ? 900 : 300, only, language: 'ar',
});

/**
 * The Arab press in Arabic, translated by lib/translate.ts. Most of what these
 * report never appears in an English edition, and many have none.
 *
 * Al Arabiya, Al Khaleej, Al Mayadeen, Al-Araby Al-Jadeed and others refuse
 * automated readers, and Al Bayan, Al Ittihad, Al Qabas, Youm7 and others have
 * no feed that answers. The README lists them. Asharq Al-Awsat began to refuse
 * everything, its English feed too, when it was asked for two more in Arabic.
 *
 * A broadcaster's Arabic service has its own name here but the same owner as
 * its English one, so the two together never confirm a story.
 */
const ARABIC_FEEDS: FeedDef[] = [
  { ...arabic('aljazeera-ar', 'https://www.aljazeera.net/aljazeerarss/a7c186be-1baa-4bd4-9d80-a84db769f779/73d0e1b4-532f-45ef-b135-bfdff8b8cab9', O('aljazeera.net', 'Al Jazeera Arabic', 'Al Jazeera Media Network', 'QA')), every: 120 },
  { ...arabic('skynewsarabia', 'https://www.skynewsarabia.com/rss', O('skynewsarabia.com', 'Sky News Arabia', 'International Media Investments', 'AE')), every: 120 },
  { ...arabic('asharq', 'https://asharq.com/rss.xml', O('asharq.com', 'Asharq News', 'Saudi Research and Media Group', 'SA')), every: 120 },
  arabic('bbc-ar', 'https://feeds.bbci.co.uk/arabic/rss.xml', O('bbc.com/arabic', 'BBC News Arabic', 'BBC', 'GB')),
  arabic('cnn-ar', 'https://arabic.cnn.com/api/v1/rss/rss.xml', O('arabic.cnn.com', 'CNN Arabic', 'Warner Bros. Discovery', 'US')),
  arabic('france24-ar', 'https://www.france24.com/ar/rss', O('france24.com/ar', 'France 24 Arabic', 'France Medias Monde', 'FR')),
  arabic('dw-ar', 'https://rss.dw.com/rdf/rss-ar-all', O('dw.com/ar', 'DW Arabic', 'Deutsche Welle', 'DE')),
  arabic('euronews-ar', 'https://arabic.euronews.com/rss', O('arabic.euronews.com', 'Euronews Arabic', 'Euronews', 'FR')),
  arabic('un-news-ar', 'https://news.un.org/feed/subscribe/ar/news/all/rss.xml', O('news.un.org', 'UN News', 'United Nations', null)),
  arabic('anadolu-ar', 'https://www.aa.com.tr/ar/rss/default?cat=live', O('aa.com.tr', 'Anadolu Agency', 'Turkish Government', 'TR')),
  arabic('alquds', 'https://www.alquds.co.uk/feed/', O('alquds.co.uk', 'Al-Quds Al-Arabi', 'Al-Quds Al-Arabi', 'GB')),
  arabic('arabi21', 'https://arabi21.com/feed', O('arabi21.com', 'Arabi21', 'Arabi21', 'GB')),
  arabic('annahar', 'https://www.annahar.com/rss', O('annahar.com', 'An-Nahar', 'An-Nahar', 'LB')),
  { ...arabic('attaqa', 'https://attaqa.net/feed', O('attaqa.net', 'Attaqa', 'Attaqa', null)), forceCategory: 'energy' },
  arabic('24ae', 'https://24.ae/rss.aspx', O('24.ae', '24.ae', '24.ae', 'AE'), 'place'),
  arabic('okaz', 'https://www.okaz.com.sa/rssFeed/0', O('okaz.com.sa', 'Okaz', 'Okaz Organization', 'SA'), 'place'),
  arabic('sabq', 'https://sabq.org/rss', O('sabq.org', 'Sabq', 'Sabq', 'SA'), 'place'),
  arabic('yemenmonitor', 'https://www.yemenmonitor.com/feed', O('yemenmonitor.com', 'Yemen Monitor', 'Yemen Monitor', 'YE'), 'place'),
  arabic('sana', 'https://sana.sy/feed/', O('sana.sy', 'SANA', 'Syrian Government', 'SY'), 'place'),
  arabic('enabbaladi-ar', 'https://www.enabbaladi.net/feed/', O('enabbaladi.net', 'Enab Baladi', 'Enab Baladi', 'SY'), 'place'),
  arabic('sudantribune-ar', 'https://sudantribune.net/feed/', O('sudantribune.net', 'Sudan Tribune', 'Sudan Tribune', 'FR'), 'place'),
  arabic('hespress-ar', 'https://www.hespress.com/feed', O('hespress.com', 'Hespress', 'Hespress', 'MA'), 'place'),
  arabic('echorouk', 'https://www.echoroukonline.com/feed', O('echoroukonline.com', 'Echorouk', 'Echorouk', 'DZ'), 'place'),
  arabic('mosaiquefm', 'https://www.mosaiquefm.net/ar/rss', O('mosaiquefm.net', 'Mosaïque FM', 'Mosaïque FM', 'TN'), 'place'),
];

/** The paper of a small place: everything it has about it is kept. */
const own = (place: string, id: string, url: string, outlet: Outlet, language?: Language): FeedDef => ({
  ...slow(id, url, outlet), only: 'any', home: place, ...(language ? { language } : {}),
});
/** A country's paper in a language that is translated. */
const translated = (language: Language, id: string, url: string, outlet: Outlet): FeedDef => ({ ...home(id, url, outlet), language });
const ownPlaces: typeof own = (...feed) => ({ ...own(...feed), only: 'place' });
/** France's broadcaster overseas has a newsroom on each of its islands. */
const la1ere = (place: string, name: string, path: string, keep = own): FeedDef =>
  keep(place, `la1ere-${place.toLowerCase()}`, `https://la1ere.franceinfo.fr/${path}/actu/rss`, O(`la1ere.franceinfo.fr/${path}`, name, 'France Télévisions', place), 'fr');

/** Everything a paper from elsewhere has filed about one place, going back months. */
const about = (id: string, url: string, outlet: Outlet): FeedDef => ({ ...more(id, url, outlet), every: 3600 });
const guardianOn = (place: string): FeedDef =>
  about(`guardian-${place}`, `https://www.theguardian.com/world/${place}/rss`, O('theguardian.com', 'The Guardian', 'Guardian Media Group', 'GB'));
const islandsBusinessOn = (place: string): FeedDef =>
  about(`islandsbusiness-${place}`, `https://islandsbusiness.com/tag/${place}/feed/`, O('islandsbusiness.com', 'Islands Business', 'Islands Business', 'FJ'));

/**
 * The papers of places the world's press can go a year without naming. Many
 * have none in English, so what they write is translated.
 *
 * Some have no paper with a feed that answers. What others write about those is
 * read from their pages on them (`about`), and they are looked for by name in
 * GDELT (see `gdeltPlaces`), which is all there is for Pitcairn and
 * Saint-Barthélemy. Aruba's and Curaçao's papers in Papiamento are not read: no
 * translator tried could be trusted with it.
 */
const SMALL_PLACE_FEEDS: FeedDef[] = [
  // Europe
  own('AX', 'alandsradio', 'https://alandsradio.ax/rss.xml', O('alandsradio.ax', 'Ålands Radio', 'Ålands Radio', 'AX'), 'sv'),
  own('AX', 'nyan', 'https://www.nyan.ax/feed/', O('nyan.ax', 'Nya Åland', 'Nya Åland', 'AX'), 'sv'),
  own('AD', 'diariandorra', 'https://www.diariandorra.ad/rss/home.xml', O('diariandorra.ad', "Diari d'Andorra", 'Premsa Andorrana', 'AD'), 'ca'),
  own('AD', 'bondia', 'https://www.bondia.ad/rss.xml', O('bondia.ad', 'BonDia Andorra', 'BonDia Andorra', 'AD'), 'ca'),
  own('GG', 'bbc-guernsey', 'https://feeds.bbci.co.uk/news/world/europe/guernsey/rss.xml', O('bbc.co.uk', 'BBC News', 'BBC', 'GB')),
  own('GG', 'bailiwickexpress', 'https://www.bailiwickexpress.com/feed/', O('bailiwickexpress.com', 'Bailiwick Express', 'All Island Media', 'GG')),
  own('JE', 'bbc-jersey', 'https://feeds.bbci.co.uk/news/world/europe/jersey/rss.xml', O('bbc.co.uk', 'BBC News', 'BBC', 'GB')),
  own('JE', 'jerseyeveningpost', 'https://jerseyeveningpost.com/feed/', O('jerseyeveningpost.com', 'Jersey Evening Post', 'All Island Media', 'JE')),
  own('IM', 'bbc-isleofman', 'https://feeds.bbci.co.uk/news/world/europe/isle_of_man/rss.xml', O('bbc.co.uk', 'BBC News', 'BBC', 'GB')),
  own('IM', 'iomtoday', 'https://www.iomtoday.co.im/news/rss', O('iomtoday.co.im', 'Isle of Man Today', 'Tindle Newspapers', 'IM')),
  own('IM', 'manxradio', 'https://www.manxradio.com/news/isle-of-man-news/feed.xml', O('manxradio.com', 'Manx Radio', 'Manx Radio', 'IM')),
  own('LI', 'landesspiegel', 'https://landesspiegel.li/feed/', O('landesspiegel.li', 'Landesspiegel', 'Landesspiegel', 'LI'), 'de'),
  own('LI', 'liezeit', 'https://www.lie-zeit.li/feed/', O('lie-zeit.li', 'lie:zeit', 'lie:zeit', 'LI'), 'de'),
  own('SM', 'sanmarinortv', 'https://www.sanmarinortv.sm/rss.xml', O('sanmarinortv.sm', 'San Marino RTV', 'San Marino RTV', 'SM'), 'it'),
  own('SM', 'libertas', 'https://www.libertas.sm/feed/', O('libertas.sm', 'Libertas', 'Libertas', 'SM'), 'it'),
  home('gov-si', 'https://www.gov.si/en/news/rss', O('gov.si', 'Government of Slovenia', 'Government of Slovenia', 'SI')),
  translated('sl', 'rtvslo', 'https://www.rtvslo.si/feeds/01.xml', O('rtvslo.si', 'RTV Slovenija', 'RTV Slovenija', 'SI')),

  // The Americas and the South Atlantic
  own('AI', 'anguillafocus', 'https://anguillafocus.com/feed/', O('anguillafocus.com', 'Anguilla Focus', 'Anguilla Focus', 'AI')),
  own('BB', 'barbadostoday', 'https://barbadostoday.bb/feed/', O('barbadostoday.bb', 'Barbados Today', 'Barbados Today', 'BB')),
  own('BB', 'nationnews', 'https://nationnews.com/feed/', O('nationnews.com', 'Nation News', 'One Caribbean Media', 'BB')),
  own('CW', 'nu-cw', 'https://nu.cw/feed/', O('nu.cw', 'nu.CW', 'nu.CW', 'CW'), 'nl'),
  own('CW', 'curacao-nu', 'https://curacao.nu/rss', O('curacao.nu', 'Curacao.nu', 'Curacao.nu', 'CW'), 'nl'),
  own('CW', 'paradisefm', 'https://www.paradisefm.cw/feed/', O('paradisefm.cw', 'Paradise FM', 'Paradise FM', 'CW'), 'nl'),
  { ...more('caribischnetwerk', 'https://caribischnetwerk.ntr.nl/feed/', O('caribischnetwerk.ntr.nl', 'Caribisch Netwerk', 'NTR', 'NL')), language: 'nl' },
  { ...more('koninkrijksrelaties', 'https://dossierkoninkrijksrelaties.nl/feed/', O('dossierkoninkrijksrelaties.nl', 'Dossier Koninkrijksrelaties', 'Dossier Koninkrijksrelaties', 'NL')), language: 'nl' },
  own('MS', 'discovermni', 'https://discovermni.com/feed/', O('discovermni.com', 'Discover Montserrat', 'Discover Montserrat', 'MS')),
  own('MS', 'gov-ms', 'https://www.gov.ms/feed/', O('gov.ms', 'Government of Montserrat', 'Government of Montserrat', 'MS')),
  own('MF', 'faxinfo', 'https://www.faxinfo.fr/feed/', O('faxinfo.fr', 'Faxinfo', 'Faxinfo', 'MF'), 'fr'),
  own('SX', 'stmaartennews', 'https://stmaartennews.com/feed/', O('stmaartennews.com', 'StMaartenNews', 'StMaartenNews', 'SX')),
  own('SX', '721news', 'https://www.721news.com/feed/', O('721news.com', '721 News', '721 News', 'SX')),
  own('SX', 'dailyherald-sx', 'https://www.thedailyherald.sx/islands?format=feed&type=rss', O('thedailyherald.sx', 'The Daily Herald', 'The Daily Herald', 'SX')),
  own('VI', 'vi-dailynews', 'https://www.virginislandsdailynews.com/search/?f=rss&t=article&c=news*&l=50&s=start_time&sd=desc', O('virginislandsdailynews.com', 'The Virgin Islands Daily News', 'The Virgin Islands Daily News', 'VI')),
  own('VI', 'vifreepress', 'https://vifreepress.com/feed/', O('vifreepress.com', 'Virgin Islands Free Press', 'Virgin Islands Free Press', 'VI')),
  la1ere('PM', 'Saint-Pierre et Miquelon La 1ère', 'saintpierremiquelon'),
  la1ere('GP', 'Guadeloupe La 1ère', 'guadeloupe', ownPlaces),
  translated('nl', 'starnieuws', 'https://www.starnieuws.com/rss/starnieuws.rss', O('starnieuws.com', 'Starnieuws', 'Starnieuws', 'SR')),
  translated('nl', 'dbsuriname', 'https://dbsuriname.com/feed/', O('dbsuriname.com', 'Dagblad Suriname', 'Dagblad Suriname', 'SR')),
  translated('nl', 'srherald', 'https://www.srherald.com/feed/', O('srherald.com', 'Suriname Herald', 'Suriname Herald', 'SR')),
  own('SH', 'gov-sh', 'https://www.sainthelena.gov.sh/feed/', O('sainthelena.gov.sh', 'St Helena Government', 'St Helena Government', 'SH')),
  own('SH', 'gov-ac', 'https://www.ascension.gov.ac/feed', O('ascension.gov.ac', 'Ascension Island Government', 'St Helena Government', 'SH')),
  own('GS', 'gov-gs', 'https://gov.gs/feed/', O('gov.gs', 'Government of South Georgia', 'Government of South Georgia', 'GS')),
  own('FK', 'penguinnews', 'https://penguin-news.com/feed/', O('penguin-news.com', 'Penguin News', 'Penguin News', 'FK')),
  own('AQ', 'antarctica-au', 'https://www.antarctica.gov.au/news/rss/', O('antarctica.gov.au', 'Australian Antarctic Program', 'Government of Australia', 'AU')),

  // Africa
  translated('pt', 'correiokianda', 'https://correiokianda.info/feed/', O('correiokianda.info', 'Correio da Kianda', 'Correio da Kianda', 'AO')),
  translated('pt', 'expansao', 'https://www.expansao.co.ao/rss', O('expansao.co.ao', 'Expansão', 'Nova Vaga', 'AO')),
  translated('pt', 'expressodasilhas', 'https://expressodasilhas.cv/rss', O('expressodasilhas.cv', 'Expresso das Ilhas', 'Expresso das Ilhas', 'CV')),
  translated('pt', 'opais-cv', 'https://opais.cv/feed/', O('opais.cv', 'O País', 'O País (Cabo Verde)', 'CV')),
  own('ST', 'telanon', 'https://www.telanon.info/feed/', O('telanon.info', 'Téla Nón', 'Téla Nón', 'ST'), 'pt'),
  own('ST', 'stp-press', 'https://www.stp-press.st/feed/', O('stp-press.st', 'STP-Press', 'Government of São Tomé and Príncipe', 'ST'), 'pt'),
  own('KM', 'habarizacomores', 'https://www.habarizacomores.com/feeds/posts/default?alt=rss', O('habarizacomores.com', 'HabarizaComores', 'HabarizaComores', 'KM'), 'fr'),
  own('KM', 'comoresinfos', 'https://www.comoresinfos.net/feed/', O('comoresinfos.net', 'Comores Infos', 'Comores Infos', 'KM'), 'fr'),
  own('SZ', 'times-sz', 'https://times.co.sz/feed/', O('times.co.sz', 'Times of Eswatini', 'African Echo', 'SZ')),
  own('SZ', 'observer-sz', 'https://eswatiniobserver.com/feed/', O('eswatiniobserver.com', 'Eswatini Observer', 'Tibiyo Taka Ngwane', 'SZ')),
  own('SZ', 'eswatinipositive', 'https://eswatinipositivenews.online/feed/', O('eswatinipositivenews.online', 'Eswatini Positive News', 'Eswatini Positive News', 'SZ')),
  translated('fr', 'gabonreview', 'https://www.gabonreview.com/feed/', O('gabonreview.com', 'Gabon Review', 'Gabon Review', 'GA')),
  translated('fr', 'gabonmediatime', 'https://gabonmediatime.com/feed/', O('gabonmediatime.com', 'Gabon Media Time', 'Gabon Media Time', 'GA')),
  translated('fr', 'infosgabon', 'https://infosgabon.com/feed/', O('infosgabon.com', 'Infos Gabon', 'Infos Gabon', 'GA')),
  translated('fr', 'aip', 'https://www.aip.ci/feed/', O('aip.ci', 'Agence Ivoirienne de Presse', 'Government of Ivory Coast', 'CI')),
  translated('fr', 'connectionivoirienne', 'https://www.connectionivoirienne.net/feed/', O('connectionivoirienne.net', 'Connection Ivoirienne', 'Connection Ivoirienne', 'CI')),
  translated('fr', 'linfodrome', 'https://www.linfodrome.com/rss', O('linfodrome.com', "L'Infodrome", "L'Infodrome", 'CI')),
  translated('fr', 'midi-mg', 'https://midi-madagasikara.mg/feed/', O('midi-madagasikara.mg', 'Midi Madagasikara', 'Midi Madagasikara', 'MG')),
  translated('fr', 'tribune-mg', 'https://www.madagascar-tribune.com/spip.php?page=backend', O('madagascar-tribune.com', 'Madagascar-Tribune', 'Madagascar-Tribune', 'MG')),
  translated('fr', 'journaldebrazza', 'https://www.journaldebrazza.com/feed/', O('journaldebrazza.com', 'Journal de Brazza', 'Journal de Brazza', 'CG')),
  translated('fr', 'vox-cg', 'https://vox.cg/feed/', O('vox.cg', 'Vox Congo', 'Vox Congo', 'CG')),
  translated('fr', 'labreve', 'https://labreveonline.com/feed/', O('labreveonline.com', 'La Brève', 'La Brève', 'CG')),
  translated('es', 'ecsaharaui', 'https://www.ecsaharaui.com/feed/', O('ecsaharaui.com', 'ECSaharaui', 'ECSaharaui', 'EH')),
  { ...more('rfi-afrique', 'https://www.rfi.fr/fr/afrique/rss', O('rfi.fr/fr', 'RFI in French', 'France Medias Monde', 'FR')), language: 'fr' },
  la1ere('RE', 'Réunion La 1ère', 'reunion', ownPlaces),

  // The Pacific
  own('AS', 'talanei', 'https://www.talanei.com/feed/', O('talanei.com', 'Talanei', 'South Seas Broadcasting', 'AS')),
  own('FM', 'gov-fm', 'https://gov.fm/feed/', O('gov.fm', 'FSM Government', 'Government of Micronesia', 'FM')),
  la1ere('WF', 'Wallis et Futuna La 1ère', 'wallisfutuna'),
  la1ere('PF', 'Polynésie La 1ère', 'polynesie', ownPlaces),
  la1ere('NC', 'Nouvelle-Calédonie La 1ère', 'nouvellecaledonie', ownPlaces),
  ...['tuvalu', 'kiribati', 'nauru'].map(islandsBusinessOn),
  ...['tuvalu', 'kiribati', 'nauru', 'norfolk-island', 'chagos-islands', 'western-sahara', 'antarctica'].map(guardianOn),
  // The French Southern Territories have scientists and no paper.
  {
    ...about('institutpolaire', 'https://institut-polaire.fr/fr/feed/', O('institut-polaire.fr', 'French Polar Institute', 'French Polar Institute', 'FR')),
    language: 'fr',
    days: 120,
  },
];

export const NEWS_FEEDS: readonly FeedDef[] = [
  ...MAIN_FEEDS, ...WORLD_FEEDS, ...LOCAL_FEEDS, ...MORE_LOCAL_FEEDS, ...ACHIEVEMENT_FEEDS, ...ARABIC_FEEDS, ...SMALL_PLACE_FEEDS,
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
 * record for are named after the domain, and never confirm each other: see
 * `ownerCounted`.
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

/** The place a feed is the paper of, if it is one. */
export const homeOf = (feed: Pick<FeedDef, 'home' | 'outlet'>): string | null =>
  feed.home === true ? feed.outlet.country : (feed.home ?? null);

/** True when the ownership group is a guess derived from the domain. */
export const isOwnerInferred = (outlet: Outlet): boolean => outlet.owner.startsWith('domain:');

/**
 * Who an outlet counts as when asking how many separate owners said something.
 *
 * Where the owner is not known, neither is whether two such outlets share one,
 * and they often do: a search for one story returns the same agency copy from
 * "Iraq Sun" and "New Jersey Telegraph", or from six local papers of one chain.
 * So all of them together count as one.
 */
export const UNKNOWN_OWNER = 'sites whose owner is not known';
export const ownerCounted = (outlet: Outlet): string => (isOwnerInferred(outlet) ? UNKNOWN_OWNER : outlet.owner);

/** For naming some of a list of owners: the known ones first. */
export const knownFirst = (owners: Iterable<string>): string[] =>
  [...owners].sort((a, b) => Number(a === UNKNOWN_OWNER) - Number(b === UNKNOWN_OWNER));

/**
 * The one source that dates a report by when it was found, not when it was
 * published. A hundred can be found in the same minute, which is not a surge.
 */
export const SEARCH_SOURCE = 'gdelt-doc';
/** The same search, for the names of places that are seldom in the news. */
export const PLACE_SEARCH = 'gdelt-places';
/** Whether an item was found by searching, and so carries no publication time. */
export const wasSearched = (via: string | undefined): boolean => via === SEARCH_SOURCE || via === PLACE_SEARCH;
