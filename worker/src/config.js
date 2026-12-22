// Tunable rules. Everything here mirrors an Iterable list or setting in the NAR project.

export const CONFIG = {
  // Static suppression lists: a profile on any of these is blocked for all mail.
  suppressionLists: [
    { id: 2366266, name: 'Global Unsubscribes' },
  ],

  // Bounces 2026 (dynamic list 4480350), rebuilt from event history.
  bounces: {
    eventsToFetch: 200,                // Iterable caps /events at 200 per call
    hardStates: ['HardBounce'],        // "HardBounce, +5" in the list UI — add the other five
    softStates: ['SoftBounceGeneral'], // "SoftBounceGeneral, +7"
    softPrefix: 'SoftBounce',          // anything starting with this counts as soft
    // Soft Bounces – Tiered Rolling Suppression (list 8418168)
    softTiers: [
      { min: 3, months: 6 },
      { min: 5, months: 9 },
      { min: 6, months: 12 },
      { min: 8, months: 24 },
    ],
    excludeIfOpenedMonths: 6,          // any open in this window clears the bounce suppression
    excludeIfClickedMonths: 6,
  },

  // Typo/Fake Emails (dynamic list 9883647). Same regex strings as the list,
  // full-match against the domain. Three were truncated in the UI — paste the full strings.
  typo: {
    domainRegex: [
      'gmial\\.com|gmai\\.com|gmaill\\.com|gmail\\.co|gmail\\.om|gmail\\.cmo|gamil\\.com|gnail\\.com|gmal\\.com|gmali\\.',
      'yaho\\.com|yahooo\\.com|yahoo\\.co|yhoo\\.com|yaoo\\.com|ahoo\\.com',
      'hotmial\\.com|hotmal\\.com|hotmai\\.com|hotmail\\.co|hotmail\\.om|htomail\\.com|outllook\\.com|outlok\\.com|o',
      'icoud\\.com|iclod\\.com|icloud\\.co|icloude\\.com',
      'aol\\.co|aoll\\.com|alo\\.com',
      'test\\.com|example\\.com|email\\.com',
      'mailinator\\.com|guerrillamail\\.com|yopmail\\.com|tempmail\\.com|temp-mail\\.org|10minutemail\\.com|maildrop\\.cc',
      '\\.clom|\\.cmo|\\.ocm|\\.cpm|\\.comm|\\.con|\\.ney|\\.neg|\\.nte|\\.ogr',
      'compas\\.com|compasss\\.com|compasse\\.com|ocmpass\\.com|conpass\\.com|copmass\\.com|comapss\\.co',
    ],
    emailStartsWith: ['test'],
    emailContains: ['example', 'none.com', 'fake.com', 'fakeemail.com'],
  },

  // Send skips: how far back to report emailSendSkip events.
  skips: { months: 6 },

  // Batch limits
  maxEmailsPerRequest: 200,
  concurrency: 6,
};
