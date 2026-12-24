/**
 * What cities are called in English-language news, where GeoNames has something
 * else. Used for the names on the map and to find cities in headlines, so that
 * both say the same.
 */

/**
 * GeoNames' name, then ours. Two towns of a country can share a name; it is the
 * largest that is meant, or the one with so many thousand people after a `|`.
 */
export const RENAMED = {
  AE: { 'Al Ain City': 'Al Ain' },
  AF: { 'Mazār-e Sharīf': 'Mazar-i-Sharif' },
  BD: { 'Cox’s Bāzār': "Cox's Bazar" },
  BE: { Gent: 'Ghent' },
  BG: { 'Veliko Tŭrnovo': 'Veliko Tarnovo', Gŭlŭbovo: 'Galabovo' },
  CA: { Québec: 'Quebec City' },
  CD: { 'Bandundu Province': 'Bandundu' },
  CH: { Luzern: 'Lucerne' },
  DE: { 'Frankfurt am Main': 'Frankfurt', Köln: 'Cologne', Hannover: 'Hanover' },
  ES: { Sevilla: 'Seville' },
  ET: { "Mek'ele": 'Mekelle', Gonder: 'Gondar' },
  GB: { 'Kingston upon Hull': 'Hull' },
  IL: { 'Petaẖ Tiqwa': 'Petah Tikva', 'Rishon LeTsiyyon': 'Rishon LeZion', 'Ashqelon': 'Ashkelon' },
  IQ: { Basrah: 'Basra', 'Al Fallūjah': 'Fallujah' },
  // The other is the city of a million people in the north.
  JP: { 'Sendai|73': 'Satsumasendai' },
  LB: { 'Nabatîyé et Tahta': 'Nabatieh' },
  LY: { Misratah: 'Misrata', Darnah: 'Derna' },
  MA: { Fes: 'Fez' },
  MM: { 'Nay Pyi Taw': 'Naypyidaw' },
  MN: { 'Ulan Bator': 'Ulaanbaatar' },
  MX: { 'Acapulco de Juárez': 'Acapulco' },
  PS: {
    // "In Gaza" is anywhere in the Strip.
    Gaza: 'Gaza City',
    'Khān Yūnis': 'Khan Younis', 'Dayr al Balaḩ': 'Deir al-Balah', 'An Nuşayrāt': 'Nuseirat', Jabālyā: 'Jabalia',
    'Bayt Lāhyā': 'Beit Lahiya', 'Bayt Ḩānūn': 'Beit Hanoun', Janīn: 'Jenin', Qabāţīyah: 'Qabatiya',
  },
  RU: { 'Rostov-na-Donu': 'Rostov-on-Don' },
  SA: { Makkah: 'Mecca', Madinah: 'Medina' },
  SD: { 'Al-Junaynah': 'El Geneina' },
  SO: { Hargeysa: 'Hargeisa', Garoowe: 'Garowe' },
  SY: { Ḩamāh: 'Hama', 'Ar Raqqah': 'Raqqa', 'As-Suwayda': 'Suwayda', 'Dar‘ā': 'Daraa' },
  // One of the two lists has a village's name on Kramatorsk.
  UA: { Odessa: 'Odesa', Zaporizhia: 'Zaporizhzhia', Mykolayiv: 'Mykolaiv', 'Petrivka|174': 'Kramatorsk' },
  US: { 'Saint Paul': 'St. Paul' },
  UZ: { 'Qo‘qon': 'Kokand', 'Marg‘ilon': 'Margilan' },
  XK: { Mitrovicë: 'Mitrovica' },
  YE: { 'Al Ḩudaydah': 'Hodeidah', "Ma'rib": 'Marib' },
};

/** Other ways headlines write a name on the map. Accents, hyphens and apostrophes need none. */
export const ALSO = {
  AR: { 'San Miguel de Tucumán': ['Tucuman'] },
  BD: { Chattogram: ['Chittagong'] },
  BR: { 'Rio de Janeiro': ['Rio'] },
  CH: { Lucerne: ['Luzern'], Geneva: ['Genève'] },
  CO: { Cartagena: ['Cartagena de Indias'] },
  DE: { Cologne: ['Köln'], Hanover: ['Hannover'], Nuremberg: ['Nürnberg'], Frankfurt: ['Frankfurt am Main'] },
  ET: { Mekelle: ['Mekele'] },
  ES: { Seville: ['Sevilla'] },
  FO: { Tórshavn: ['Thorshavn'] },
  FR: { Marseille: ['Marseilles'], Lyon: ['Lyons'] },
  GB: { Derry: ['Londonderry'], 'Newcastle upon Tyne': ['Newcastle'] },
  IN: { Mumbai: ['Bombay'], Kolkata: ['Calcutta'], Bengaluru: ['Bangalore'], Gurugram: ['Gurgaon'], Prayagraj: ['Allahabad'], Mysuru: ['Mysore'] },
  IQ: { Erbil: ['Irbil'] },
  LB: { Nabatieh: ['Nabatiyeh'], Baalbek: ['Baalbeck'] },
  MA: { Marrakesh: ['Marrakech'], Fez: ['Fes'], Tangier: ['Tangiers'] },
  MM: { Yangon: ['Rangoon'], Naypyidaw: ['Naypyitaw'] },
  MN: { Ulaanbaatar: ['Ulan Bator'] },
  PH: { 'Cebu City': ['Cebu'], Davao: ['Davao City'] },
  PS: { 'Khan Younis': ['Khan Yunis', 'Khan Yunus', 'Khan Younes'], Jabalia: ['Jabaliya'], 'Beit Lahiya': ['Beit Lahia'], 'Deir al-Balah': ['Deir el-Balah'] },
  RU: { 'Saint Petersburg': ['St Petersburg'], 'Rostov-on-Don': ['Rostov'] },
  SA: { Mecca: ['Makkah'], Medina: ['Madinah'], Jeddah: ['Jiddah'] },
  SD: { 'El Fasher': ['Al Fasher', 'Al Fashir'], 'El Geneina': ['Geneina', 'Al Junaynah'], 'El Obeid': ['Al Ubayyid', 'Al Obeid'] },
  SO: { Kismayo: ['Kismayu'] },
  SY: { 'Deir ez-Zor': ['Deir al-Zour', 'Deir Ezzor', 'Deir al-Zor'], Suwayda: ['Sweida', 'Sueida', 'As Suwayda'], Daraa: ['Deraa'] },
  TW: { 'Hualien City': ['Hualien'] },
  UA: { Kyiv: ['Kiev'], Kharkiv: ['Kharkov'], Odesa: ['Odessa'], Lviv: ['Lvov'], Zaporizhzhia: ['Zaporizhia', 'Zaporozhye'] },
  US: { 'New York City': ['New York'], 'St. Louis': ['Saint Louis'], 'St. Paul': ['Saint Paul'], Washington: ['Washington DC'], 'St. Petersburg': ['Saint Petersburg'] },
  YE: { Hodeidah: ['Hodeida', 'Hudaydah', 'Al Hudaydah'], Sanaa: ['Sana'], Taiz: ['Taizz'] },
  ZA: { Gqeberha: ['Port Elizabeth'], Emalahleni: ['Witbank'] },
};

/** Where names are written in letters of our own only by transcription, whose marks no newspaper prints. */
const TRANSCRIBED = new Set('AE AF AM BD BG BH BT CY EG ER ET GE GR IL IN IQ IR JO JP KP KR KW KZ LB LK LY MM MR NP OM PK PS QA RU SA SD SO SS SY TH TJ UA UZ YE'.split(' '));

export const plain = (name, iso2) => {
  if (!TRANSCRIBED.has(iso2)) return name;
  const letters = name.normalize('NFD').replace(/\p{M}|[‘’ʻʼʿʾʹ`]/gu, '').normalize('NFC');
  // Korean lists say what kind of town it is, and write a stronger p, t or k with an apostrophe.
  return iso2 === 'KP' || iso2 === 'KR' ? letters.replace(/-(up|si)$/, '').replace(/'/g, '') : letters;
};

/** Gives a country's towns their names. `rows` are as in web/public/data/near, and are changed. */
export function rename(rows) {
  const first = new Map();
  for (const row of rows) {
    const key = `${row[4]}/${row[0]}`;
    const known = first.get(key);
    if (!known || row[3] > known[3]) first.set(key, row);
  }
  for (const [iso2, names] of Object.entries(RENAMED)) {
    for (const [was, name] of Object.entries(names)) {
      const [of, people] = was.split('|');
      const row = people ? rows.find((r) => r[4] === iso2 && r[0] === of && r[3] === +people) : first.get(`${iso2}/${of}`);
      if (row) row[0] = name;
    }
  }
  for (const row of rows) row[0] = plain(row[0], row[4]);
}
