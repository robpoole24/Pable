/* ═══════════════════════════════════════════════════════════════════════
   PABLE — curated-videos.js
   Hand-picked videos for wars and eras: they go to the front of their
   slider on every event that belongs to the topic, before anything found
   by matching titles or by YouTube search. Use it for videos that belong
   but whose titles never name the war ("Hardtack & Hell Fire Stew").

   Each entry:
     topic   the name shown in diagnostics
     match   a pattern tested against the event's war, its name and its sentence
     from/to the years the topic covers (an event outside them never gets the list)
     cooking / fun / videos   YouTube video ids for the Cooking, Fun History and main sliders
   Videos are looked up in data/video-library.json for their titles; an id that
   isn't in the library still shows, titled by its channel.
   ═══════════════════════════════════════════════════════════════════════ */
'use strict';
module.exports = [
  {
    topic: 'American Civil War',
    match: /american civil war|\bcivil war\b|war between the states|confedera(te|cy)|\bunion army\b/i,
    from: 1860, to: 1866,
    cooking: [
      'l-S3_L38Ttw',   // Civil War Hardtack (Tasting History)
      'KTVPV-15GL0',   // Hardtack & Hell Fire Stew
      'ZfOanv9oUv4',   // How to Brew Civil War Coffee with Sweet Potatoes
      'Yh06B9GsvUc',   // The Picnic at the Battle of Bull Run
      '7jlfoKhJkCE',   // Civil War Prison Food - Andersonville to Elmira
      'AgKn_LrZ2Yc',   // Salt Pork - The Ration of Soldiers, Sailors, & Pioneers
      'IB1C0BL0ZlA',   // Civil War Bread Pudding
      'CTdZHcYrAMA',   // Fruitcake from the Civil War
      'ieGXXhthp_8',   // The History of Fruitcake
      'RaSlwPu7bss',   // The Bizarre History of Salisbury Steak
      'YfoYWZ3OCY0',   // Civil War Cranberry Apple Pie
    ],
    fun: [],
    videos: [],
  },
];
