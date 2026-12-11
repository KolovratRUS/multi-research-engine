/** Immutable artifact identities for the locked S14R primary diagnostic only. */
export const MLB_RETAINED_PRIMARY_ARTIFACT_PINS_V1 = Object.freeze({
  primaryInputs: Object.freeze({
    path: 'P5F-C7B-S5B-S14R/inputs.json',
    bytes: 3032935,
    sha256: 'c020d2593e2ec7dea227f887f99e67a602b4c74409c784a071ba90007c8f4a71',
  }),
  S9: Object.freeze({
    projection: Object.freeze({
      path: 'P5F-C7B-S5B-S9/schedule-observations.json',
      bytes: 1608074,
      sha256: 'b6839808950bfd6b88d3721b7304f594fe319a223a83f90eb9d9b0fd5829c21d',
    }),
    acquisition: Object.freeze({
      path: 'P5F-C7B-S5B-S9/schedule-acquisition.json',
      bytes: 1929,
      sha256: 'f1ce708aecca58a82c4a62ad574831d9cecf49f7aeffeb3e7fef53a2466c0ea4',
    }),
  }),
  S11R: Object.freeze({
    projection: Object.freeze({
      path: 'P5F-C7B-S5B-S11R/schedule-allowlisted.json',
      bytes: 279462,
      sha256: '57dfb7ae5e31ad1c1c7abd8ac663012d0143e97830a69e24ce2e7278cf99e242',
    }),
    acquisition: Object.freeze({
      path: 'P5F-C7B-S5B-S11R/schedule-attempt-ledger.json',
      bytes: 2135,
      sha256: '0006e9ec43794bc06e1f5cb9b0930a98901c429d478a3e678b56df3c74b8708a',
    }),
  }),
});
