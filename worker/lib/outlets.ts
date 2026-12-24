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
   */
  only?: 'subject' | 'place';
  /** Set where it is not in English, so that its reports are translated first. */
  language?: Language;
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
 *   - Dawn, The Korea Herald and the Philippine Inquirer answer anyone but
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
const local = (id: string, url: string, outlet: Outlet): FeedDef => ({ id, url, outlet, sourceType: 'news', every: 900, only: 'place' });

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

const arabic = (id: string, url: string, outlet: Outlet, only: FeedDef['only'] = 'subject'): FeedDef => ({
  id, url, outlet, sourceType: 'news', every: only === 'place' ? 900 : 300, only, language: 'ar',
});

/**
 * The Arab press in Arabic, translated by lib/translate.ts. Most of what these
 * report never appears in an English edition, and many have none.
 *
 * Al Arabiya, Al Khaleej, Al Mayadeen, Al-Araby Al-Jadeed and others refuse
 * automated readers, and Al Bayan, Al Ittihad, Al Qabas, Youm7 and others have
 * no feed that answers. The README lists them.
 *
 * A broadcaster's Arabic service has its own name here but the same owner as
 * its English one, so the two together never confirm a story.
 */
const ARABIC_FEEDS: FeedDef[] = [
  { ...arabic('aljazeera-ar', 'https://www.aljazeera.net/aljazeerarss/a7c186be-1baa-4bd4-9d80-a84db769f779/73d0e1b4-532f-45ef-b135-bfdff8b8cab9', O('aljazeera.net', 'Al Jazeera Arabic', 'Al Jazeera Media Network', 'QA')), every: 120 },
  { ...arabic('skynewsarabia', 'https://www.skynewsarabia.com/rss', O('skynewsarabia.com', 'Sky News Arabia', 'International Media Investments', 'AE')), every: 120 },
  { ...arabic('asharq', 'https://asharq.com/rss.xml', O('asharq.com', 'Asharq News', 'Saudi Research and Media Group', 'SA')), every: 120 },
  arabic('aawsat-gulf', 'https://aawsat.com/feed/gulf', O('aawsat.com', 'Asharq Al-Awsat', 'Saudi Research and Media Group', 'SA')),
  arabic('aawsat-arab', 'https://aawsat.com/feed/arab-world', O('aawsat.com', 'Asharq Al-Awsat', 'Saudi Research and Media Group', 'SA')),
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

export const NEWS_FEEDS: readonly FeedDef[] = [...MAIN_FEEDS, ...WORLD_FEEDS, ...LOCAL_FEEDS, ...ARABIC_FEEDS];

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
