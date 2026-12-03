import assert from "node:assert/strict";
import test from "node:test";

import { createStrataExtensionTools } from "../src/ai-tools.js";
import { isPatternTerm } from "../src/query.js";
import { createSearchSession } from "../src/search.js";

function createFixtureAdapter(nodesList, refPairs = [], frecencyMap = {}) {
  const nodes = new Map();
  const parents = new Map();
  const referrers = new Map();
  const codeBlocks = new Set();

  for (const n of nodesList) {
    nodes.set(n.id, n);
    if (n.parentId !== undefined) parents.set(n.id, n.parentId);
    if (n.isCode) codeBlocks.add(n.id);
  }
  for (const [r, x] of refPairs) {
    if (!referrers.has(x)) referrers.set(x, []);
    referrers.get(x).push(r);
  }

  const pageOf = (id) => {
    let cur = id;
    while (parents.has(cur)) cur = parents.get(cur);
    return nodes.get(cur);
  };

  const adapter = {
    async buildIndex() {
      const clonedRefs = new Map();
      for (const [k, v] of referrers) clonedRefs.set(k, [...v]);
      const pageReferrers = new Map();
      for (const n of nodes.values()) {
        if (n.isPage || !Array.isArray(n.refs)) continue;
        for (const targetId of n.refs) {
          if (!nodes.get(targetId)?.isPage) continue;
          if (!pageReferrers.has(targetId)) pageReferrers.set(targetId, []);
          pageReferrers.get(targetId).push(n.id);
        }
      }
      return {
        parents: new Map(parents),
        referrers: clonedRefs,
        pageReferrers,
        codeBlocks: new Set(codeBlocks),
      };
    },
    async scanTerm(term) {
      const isPattern = isPatternTerm(term);
      const re = isPattern ? new RegExp(term.pattern, "i") : null;
      const needle = isPattern ? "" : term.toLowerCase();
      const out = { blocks: [], blockTexts: [], blockTimes: [], pages: [], pageTexts: [], pageTimes: [] };
      for (const n of nodes.values()) {
        if (isPattern ? re.test(n.text) : n.text.toLowerCase().includes(needle)) {
          const side = n.isPage ? "page" : "block";
          out[`${side}s`].push(n.id);
          out[`${side}Texts`].push(n.text);
          out[`${side}Times`].push(n.time ?? 0);
        }
      }
      return out;
    },
    async scanRefs(pageId) {
      const page = nodes.get(pageId);
      const blocks = [];
      const blockTimes = [];
      for (const n of nodes.values()) {
        if (n.refs?.includes(pageId)) {
          blocks.push(n.id);
          blockTimes.push(n.time ?? 0);
        }
      }
      return { blocks, blockTimes, pages: [pageId], pageTimes: [page?.time ?? 0] };
    },
    async pageTitles() {
      const exact = new Map();
      const lower = new Map();
      for (const n of nodes.values()) {
        if (!n.isPage) continue;
        exact.set(n.text, n.id);
        lower.set(n.text.toLowerCase(), n.id);
      }
      return { exact, lower };
    },
    async pageCount() {
      return [...nodes.values()].filter((n) => n.isPage).length;
    },
    async allBlockStrings() {
      return [...nodes.values()].filter((n) => !n.isPage).map((n) => n.text);
    },
    async uidsToIds(uids) {
      const out = new Map();
      for (const n of nodes.values()) {
        if (uids.includes(n.uid)) out.set(n.uid, n.id);
      }
      return out;
    },
    async pullNodes(ids) {
      const map = new Map();
      for (const id of ids) {
        const n = nodes.get(id);
        if (!n) continue;
        const page = pageOf(id);
        map.set(id, {
          id: n.id,
          uid: n.uid,
          isPage: Boolean(n.isPage),
          text: n.text,
          pageTitle: page ? page.text : "",
          pageUid: page ? page.uid : "",
          time: n.time ?? 0,
        });
      }
      return map;
    },
  };

  const session = createSearchSession({
    adapter,
    yieldTurn: async () => {},
    getFrecency: () => frecencyMap,
  });

  const runtime = {
    getSession: () => session,
    getSettings: () => ({
      levels: 4,
      searchCode: false,
      followRefs: true,
      followPageLinks: true,
      hiddenBranches: [],
      wordForms: true,
    }),
  };

  const [tool] = createStrataExtensionTools({ runtime, version: "0.6.1" }).tools;
  return { session, tool };
}

function buildBaselineFixture() {
  const T1 = Date.UTC(2026, 10, 20);
  const T2 = Date.UTC(2026, 10, 30);

  const nodes = [
    // Page 1: Kitchen (README examples)
    { id: 1, uid: "pg-kitchen", text: "Kitchen", isPage: true, time: T1 },
    { id: 2, uid: "b-all3", text: "Salted pepper Steak", parentId: 1, time: T2 },
    { id: 3, uid: "b-ps", text: "Pepper Steak", parentId: 1, time: T1 },
    { id: 4, uid: "b-salt", text: "Add Salt to it.", parentId: 3, time: T2 },
    { id: 5, uid: "b-salad", text: "Chili and Lime salad", parentId: 1, time: T1 },
    { id: 6, uid: "b-dress", text: "Salt and pepper the dressing", parentId: 5, time: T1 },
    { id: 7, uid: "b-good", text: "Tastes good with:", parentId: 5, time: T1 },
    { id: 8, uid: "b-steak-deep", text: "Steak", parentId: 7, time: T2 },

    // Page 2: Grill (ref + page link + word forms)
    { id: 10, uid: "pg-grill", text: "Grill Notes", isPage: true, time: T1 },
    { id: 11, uid: "b-ref-host", text: "Marinate with thyme ((b-ref-target))", parentId: 10, time: T2 },
    { id: 12, uid: "b-link-host", text: "Serve with garlic [[Sauce Book]]", parentId: 10, refs: [20], time: T2 },
    { id: 13, uid: "b-plan-exact", text: "Planning the autumn menu", parentId: 10, time: T1 },
    { id: 14, uid: "b-plan-stem", text: "We plan the autumn dinner", parentId: 10, time: T2 },

    // Page 3: Pantry (block ref target)
    { id: 15, uid: "pg-pantry", text: "Pantry", isPage: true, time: T1 },
    { id: 16, uid: "b-ref-target", text: "Fresh rosemary sprig", parentId: 15, time: T1 },

    // Page 4: Sauce Book (linked page)
    { id: 20, uid: "pg-sauce", text: "Sauce Book", isPage: true, time: T1 },
    { id: 21, uid: "b-sauce-lemon", text: "Squeeze lemon juice", parentId: 20, time: T2 },

    // Page 5: Weak & near-miss graph (alpha + beta cluster, odd word gamma/zeta)
    { id: 30, uid: "pg-lab", text: "Lab Notebook", isPage: true, time: T1 },
    { id: 31, uid: "b-ab1", text: "alpha protocol with beta check", parentId: 30, time: T2 },
    { id: 32, uid: "b-ab2", text: "alpha calibration", parentId: 30, time: T1 },
    { id: 33, uid: "b-ab2-c", text: "beta verification", parentId: 32, time: T1 },
    { id: 34, uid: "b-ab3", text: "alpha beta summary", parentId: 30, time: T1 },
    { id: 35, uid: "b-ab4", text: "alpha and beta checklist", parentId: 30, time: T1 },
    { id: 36, uid: "b-ag1", text: "alpha notes with gamma", parentId: 50, time: T1 },
    // Weak full hit on its own page (alpha at depth 2, beta at depth 2, gamma at depth 2 -> 30 pts < 50)
    { id: 39, uid: "pg-archive", text: "Archive", isPage: true, time: T1 },
    { id: 40, uid: "b-weak-root", text: "Quarterly archive", parentId: 39, time: T1 },
    { id: 41, uid: "b-weak-d1", text: "Section one", parentId: 40, time: T1 },
    { id: 42, uid: "b-weak-a", text: "alpha note", parentId: 41, time: T1 },
    { id: 43, uid: "b-weak-d2", text: "Section two", parentId: 40, time: T1 },
    { id: 44, uid: "b-weak-b", text: "beta note", parentId: 43, time: T1 },
    { id: 45, uid: "b-weak-d3", text: "Section three", parentId: 40, time: T1 },
    { id: 46, uid: "b-weak-g", text: "gamma footnote", parentId: 45, time: T1 },
    // Unrelated gamma and zeta hits on separate pages so gamma/zeta have low association with alpha+beta
    { id: 50, uid: "pg-misc1", text: "Misc One", isPage: true, time: T1 },
    { id: 51, uid: "b-g1", text: "gamma ray essay", parentId: 50, time: T1 },
    { id: 52, uid: "b-z1", text: "zeta function notes", parentId: 50, time: T1 },
    { id: 60, uid: "pg-misc2", text: "Misc Two", isPage: true, time: T1 },
    { id: 61, uid: "b-g2", text: "gamma detector", parentId: 60, time: T1 },
    { id: 62, uid: "b-z2", text: "zeta zero", parentId: 60, time: T1 },
    { id: 70, uid: "pg-misc3", text: "Misc Three", isPage: true, time: T1 },
    { id: 71, uid: "b-g3", text: "gamma burst", parentId: 70, time: T1 },
    { id: 72, uid: "b-z3", text: "zeta prime", parentId: 70, time: T1 },
  ];

  const refs = [[11, 16]]; // b-ref-host references b-ref-target
  const frecency = { "b-ps": 2.5 };
  return { nodes, refs, frecency };
}

// Golden 0.6.1 snapshot recorded before any v0.7 src/ changes (§1.6 no-ranking-change guard).
const BASELINE_QUERIES = [
  "pepper salt steak",
  "thyme rosemary",
  "garlic lemon",
  "planning autumn",
  "alpha beta gamma",
  "alpha beta zeta",
  "[[Sauce Book]] garlic",
  "Grill Notes thyme",
];

test("v0.7 §1.6: no ranking, section, or strata_search change from 0.6.1", async () => {
  const { nodes, refs, frecency } = buildBaselineFixture();
  const { session, tool } = createFixtureAdapter(nodes, refs, frecency);

  const actual = {};
  for (const q of BASELINE_QUERIES) {
    const res = await session.search(q, {
      maxLevels: 4,
      searchCode: false,
      followRefs: true,
      followPageLinks: true,
      wordForms: true,
      autocorrect: false,
    });
    const ai = await tool.execute({ query: q, levels: 4, autocorrect: false });
    actual[q] = {
      total: res.total,
      exactTotal: res.exactTotal,
      formTotal: res.formTotal,
      linkTotal: res.linkTotal,
      closest: res.closest,
      weak: res.weak,
      oddWord: res.oddWord,
      nearFirst: res.nearFirst,
      results: res.results.map((r) => r.uid),
      likely: res.likely.map((r) => r.uid),
      groups: res.groups.map((g) => ({
        without: g.without,
        termIndex: g.termIndex,
        results: g.results.map((r) => r.uid),
      })),
      ai,
    };
  }

  assert.deepEqual(actual, EXPECTED_061);
});

const EXPECTED_061 = {
  "pepper salt steak": {
    "total": 3,
    "exactTotal": 3,
    "formTotal": 0,
    "linkTotal": 0,
    "closest": false,
    "weak": false,
    "oddWord": null,
    "nearFirst": false,
    "results": [
      "b-all3",
      "b-ps",
      "b-salad"
    ],
    "likely": [],
    "groups": [],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "pepper",
          "salt",
          "steak"
        ],
        "exclude": [],
        "ignored": []
      },
      "levels": 4,
      "total": 3,
      "form_total": 0,
      "link_total": 0,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [
        {
          "uid": "b-all3",
          "type": "block",
          "page": "Kitchen",
          "path": [
            "Kitchen"
          ],
          "text": "Salted pepper Steak",
          "points": 3000,
          "evidence": []
        },
        {
          "uid": "b-ps",
          "type": "block",
          "page": "Kitchen",
          "path": [
            "Kitchen"
          ],
          "text": "Pepper Steak",
          "points": 2100,
          "evidence": [
            {
              "uid": "b-salt",
              "text": "Add Salt to it.",
              "levels_down": 1,
              "terms": [
                "salt"
              ],
              "via_reference": false,
              "quality": 3
            }
          ]
        },
        {
          "uid": "b-salad",
          "type": "block",
          "page": "Kitchen",
          "path": [
            "Kitchen"
          ],
          "text": "Chili and Lime salad",
          "points": 210,
          "evidence": [
            {
              "uid": "b-dress",
              "text": "Salt and pepper the dressing",
              "levels_down": 1,
              "terms": [
                "pepper",
                "salt"
              ],
              "via_reference": false,
              "quality": 3
            },
            {
              "uid": "b-steak-deep",
              "text": "Steak",
              "levels_down": 2,
              "terms": [
                "steak"
              ],
              "via_reference": false,
              "quality": 3
            }
          ]
        }
      ]
    }
  },
  "thyme rosemary": {
    "total": 1,
    "exactTotal": 1,
    "formTotal": 0,
    "linkTotal": 0,
    "closest": false,
    "weak": false,
    "oddWord": null,
    "nearFirst": false,
    "results": [
      "b-ref-host"
    ],
    "likely": [],
    "groups": [],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "thyme",
          "rosemary"
        ],
        "exclude": [],
        "ignored": []
      },
      "levels": 4,
      "total": 1,
      "form_total": 0,
      "link_total": 0,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [
        {
          "uid": "b-ref-host",
          "type": "block",
          "page": "Grill Notes",
          "path": [
            "Grill Notes"
          ],
          "text": "Marinate with thyme ((b-ref-target))",
          "points": 1100,
          "evidence": [
            {
              "uid": "b-ref-target",
              "text": "Fresh rosemary sprig",
              "levels_down": 1,
              "terms": [
                "rosemary"
              ],
              "via_reference": true,
              "quality": 3
            }
          ]
        }
      ]
    }
  },
  "garlic lemon": {
    "total": 1,
    "exactTotal": 0,
    "formTotal": 0,
    "linkTotal": 1,
    "closest": false,
    "weak": false,
    "oddWord": null,
    "nearFirst": false,
    "results": [
      "b-link-host"
    ],
    "likely": [],
    "groups": [],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "garlic",
          "lemon"
        ],
        "exclude": [],
        "ignored": []
      },
      "levels": 4,
      "total": 1,
      "form_total": 0,
      "link_total": 1,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [
        {
          "via_page_link": true,
          "uid": "b-link-host",
          "type": "block",
          "page": "Grill Notes",
          "path": [
            "Grill Notes"
          ],
          "text": "Serve with garlic [[Sauce Book]]",
          "points": 1010,
          "evidence": [
            {
              "uid": "b-sauce-lemon",
              "text": "Squeeze lemon juice",
              "levels_down": 2,
              "terms": [
                "lemon"
              ],
              "via_reference": false,
              "via_page_link": true,
              "quality": 3
            }
          ]
        }
      ]
    }
  },
  "planning autumn": {
    "total": 2,
    "exactTotal": 1,
    "formTotal": 1,
    "linkTotal": 0,
    "closest": false,
    "weak": false,
    "oddWord": null,
    "nearFirst": false,
    "results": [
      "b-plan-exact",
      "b-plan-stem"
    ],
    "likely": [],
    "groups": [],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "planning",
          "autumn"
        ],
        "exclude": [],
        "ignored": []
      },
      "levels": 4,
      "total": 2,
      "form_total": 1,
      "link_total": 0,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [
        {
          "uid": "b-plan-exact",
          "type": "block",
          "page": "Grill Notes",
          "path": [
            "Grill Notes"
          ],
          "text": "Planning the autumn menu",
          "points": 2000,
          "evidence": []
        },
        {
          "word_form": true,
          "uid": "b-plan-stem",
          "type": "block",
          "page": "Grill Notes",
          "path": [
            "Grill Notes"
          ],
          "text": "We plan the autumn dinner",
          "points": 2000,
          "evidence": []
        }
      ]
    }
  },
  "alpha beta gamma": {
    "total": 1,
    "exactTotal": 1,
    "formTotal": 0,
    "linkTotal": 0,
    "closest": false,
    "weak": true,
    "oddWord": {
      "index": 2,
      "term": "gamma"
    },
    "nearFirst": false,
    "results": [
      "b-weak-root"
    ],
    "likely": [
      "b-ab1",
      "b-ab4",
      "b-ab3"
    ],
    "groups": [
      {
        "without": "beta",
        "termIndex": 1,
        "results": [
          "b-ag1"
        ]
      },
      {
        "without": "gamma",
        "termIndex": 2,
        "results": [
          "b-ab2"
        ]
      }
    ],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "alpha",
          "beta",
          "gamma"
        ],
        "exclude": [],
        "ignored": []
      },
      "levels": 4,
      "total": 1,
      "form_total": 0,
      "link_total": 0,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [
        {
          "uid": "b-weak-root",
          "type": "block",
          "page": "Archive",
          "path": [
            "Archive"
          ],
          "text": "Quarterly archive",
          "points": 30,
          "evidence": [
            {
              "uid": "b-weak-a",
              "text": "alpha note",
              "levels_down": 2,
              "terms": [
                "alpha"
              ],
              "via_reference": false,
              "quality": 3
            },
            {
              "uid": "b-weak-b",
              "text": "beta note",
              "levels_down": 2,
              "terms": [
                "beta"
              ],
              "via_reference": false,
              "quality": 3
            },
            {
              "uid": "b-weak-g",
              "text": "gamma footnote",
              "levels_down": 2,
              "terms": [
                "gamma"
              ],
              "via_reference": false,
              "quality": 3
            }
          ]
        }
      ],
      "odd_word": "gamma",
      "likely": [
        {
          "uid": "b-ab1",
          "type": "block",
          "page": "Lab Notebook",
          "path": [
            "Lab Notebook"
          ],
          "text": "alpha protocol with beta check",
          "points": 2000,
          "evidence": [],
          "without": "gamma"
        },
        {
          "uid": "b-ab4",
          "type": "block",
          "page": "Lab Notebook",
          "path": [
            "Lab Notebook"
          ],
          "text": "alpha and beta checklist",
          "points": 2000,
          "evidence": [],
          "without": "gamma"
        },
        {
          "uid": "b-ab3",
          "type": "block",
          "page": "Lab Notebook",
          "path": [
            "Lab Notebook"
          ],
          "text": "alpha beta summary",
          "points": 2000,
          "evidence": [],
          "without": "gamma"
        }
      ],
      "groups": [
        {
          "without": "beta",
          "results": [
            {
              "uid": "b-ag1",
              "type": "block",
              "page": "Misc One",
              "path": [
                "Misc One"
              ],
              "text": "alpha notes with gamma",
              "points": 2000,
              "evidence": []
            }
          ]
        },
        {
          "without": "gamma",
          "results": [
            {
              "uid": "b-ab2",
              "type": "block",
              "page": "Lab Notebook",
              "path": [
                "Lab Notebook"
              ],
              "text": "alpha calibration",
              "points": 1100,
              "evidence": [
                {
                  "uid": "b-ab2-c",
                  "text": "beta verification",
                  "levels_down": 1,
                  "terms": [
                    "beta"
                  ],
                  "via_reference": false,
                  "quality": 3
                }
              ]
            }
          ]
        }
      ]
    }
  },
  "alpha beta zeta": {
    "total": 3,
    "exactTotal": 3,
    "formTotal": 0,
    "linkTotal": 0,
    "closest": true,
    "weak": false,
    "oddWord": {
      "index": 2,
      "term": "zeta"
    },
    "nearFirst": false,
    "results": [
      "b-ab2",
      "pg-misc1",
      "b-weak-root"
    ],
    "likely": [
      "b-ab1",
      "b-ab4",
      "b-ab3"
    ],
    "groups": [],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "alpha",
          "beta",
          "zeta"
        ],
        "exclude": [],
        "ignored": []
      },
      "levels": 4,
      "total": 0,
      "form_total": 0,
      "link_total": 0,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [],
      "odd_word": "zeta",
      "likely": [
        {
          "uid": "b-ab1",
          "type": "block",
          "page": "Lab Notebook",
          "path": [
            "Lab Notebook"
          ],
          "text": "alpha protocol with beta check",
          "points": 2000,
          "evidence": [],
          "without": "zeta"
        },
        {
          "uid": "b-ab4",
          "type": "block",
          "page": "Lab Notebook",
          "path": [
            "Lab Notebook"
          ],
          "text": "alpha and beta checklist",
          "points": 2000,
          "evidence": [],
          "without": "zeta"
        },
        {
          "uid": "b-ab3",
          "type": "block",
          "page": "Lab Notebook",
          "path": [
            "Lab Notebook"
          ],
          "text": "alpha beta summary",
          "points": 2000,
          "evidence": [],
          "without": "zeta"
        }
      ],
      "closest": [
        {
          "uid": "b-ab2",
          "type": "block",
          "page": "Lab Notebook",
          "path": [
            "Lab Notebook"
          ],
          "text": "alpha calibration",
          "points": 1100,
          "evidence": [
            {
              "uid": "b-ab2-c",
              "text": "beta verification",
              "levels_down": 1,
              "terms": [
                "beta"
              ],
              "via_reference": false,
              "quality": 3
            }
          ],
          "without": "zeta"
        },
        {
          "uid": "pg-misc1",
          "type": "page",
          "page": "Misc One",
          "path": [],
          "text": "Misc One",
          "points": 200,
          "evidence": [
            {
              "uid": "b-ag1",
              "text": "alpha notes with gamma",
              "levels_down": 1,
              "terms": [
                "alpha"
              ],
              "via_reference": false,
              "quality": 3
            },
            {
              "uid": "b-z1",
              "text": "zeta function notes",
              "levels_down": 1,
              "terms": [
                "zeta"
              ],
              "via_reference": false,
              "quality": 3
            }
          ],
          "without": "beta"
        },
        {
          "uid": "b-weak-root",
          "type": "block",
          "page": "Archive",
          "path": [
            "Archive"
          ],
          "text": "Quarterly archive",
          "points": 20,
          "evidence": [
            {
              "uid": "b-weak-a",
              "text": "alpha note",
              "levels_down": 2,
              "terms": [
                "alpha"
              ],
              "via_reference": false,
              "quality": 3
            },
            {
              "uid": "b-weak-b",
              "text": "beta note",
              "levels_down": 2,
              "terms": [
                "beta"
              ],
              "via_reference": false,
              "quality": 3
            }
          ],
          "without": "zeta"
        }
      ]
    }
  },
  "[[Sauce Book]] garlic": {
    "total": 1,
    "exactTotal": 1,
    "formTotal": 0,
    "linkTotal": 0,
    "closest": false,
    "weak": false,
    "oddWord": null,
    "nearFirst": false,
    "results": [
      "b-link-host"
    ],
    "likely": [],
    "groups": [],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "garlic"
        ],
        "exclude": [],
        "ignored": [],
        "refs": [
          "Sauce Book"
        ]
      },
      "levels": 4,
      "total": 1,
      "form_total": 0,
      "link_total": 0,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [
        {
          "uid": "b-link-host",
          "type": "block",
          "page": "Grill Notes",
          "path": [
            "Grill Notes"
          ],
          "text": "Serve with garlic [[Sauce Book]]",
          "points": 2000,
          "evidence": []
        }
      ]
    }
  },
  "Grill Notes thyme": {
    "total": 1,
    "exactTotal": 1,
    "formTotal": 0,
    "linkTotal": 0,
    "closest": false,
    "weak": false,
    "oddWord": null,
    "nearFirst": false,
    "results": [
      "pg-grill"
    ],
    "likely": [],
    "groups": [],
    "ai": {
      "ok": true,
      "query": {
        "include": [
          "grill",
          "notes",
          "thyme"
        ],
        "exclude": [],
        "ignored": []
      },
      "levels": 4,
      "total": 1,
      "form_total": 0,
      "link_total": 0,
      "missing": [],
      "scopes": [],
      "hidden": [],
      "corrected": {},
      "suggestions": {},
      "results": [
        {
          "uid": "pg-grill",
          "type": "page",
          "page": "Grill Notes",
          "path": [],
          "text": "Grill Notes",
          "points": 2100,
          "evidence": [
            {
              "uid": "b-ref-host",
              "text": "Marinate with thyme ((b-ref-target))",
              "levels_down": 1,
              "terms": [
                "thyme"
              ],
              "via_reference": false,
              "quality": 3
            }
          ]
        }
      ]
    }
  }
};
