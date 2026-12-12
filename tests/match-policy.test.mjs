import test from 'node:test';
import assert from 'node:assert/strict';
import {validate} from '../src/match-policy.mjs';
const cases=[
  [
    "join",
    {
      "cfg": {
        "ends": 2,
        "form": "std",
        "adv": true
      },
      "st": "open",
      "host": {
        "uid": "A"
      },
      "guest": null,
      "seq": 0
    },
    {
      "st": "play",
      "seq": 1,
      "g": {
        "end": 0,
        "throwIdx": 0,
        "hammer": "y",
        "over": false,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null
      }
    },
    "B",
    null
  ],
  [
    "self join",
    {
      "cfg": {
        "ends": 2,
        "form": "std",
        "adv": true
      },
      "st": "open",
      "host": {
        "uid": "A"
      },
      "guest": null,
      "seq": 0
    },
    {
      "st": "play",
      "seq": 1,
      "g": {
        "end": 0,
        "throwIdx": 0,
        "hammer": "y",
        "over": false,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null
      }
    },
    "A",
    "invalid_join"
  ],
  [
    "throw",
    {
      "cfg": {
        "ends": 2,
        "form": "std",
        "adv": true
      },
      "st": "play",
      "host": {
        "uid": "A"
      },
      "guest": {
        "uid": "B"
      },
      "seq": 1,
      "g": {
        "end": 0,
        "throwIdx": 0,
        "hammer": "y",
        "over": false,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null
      }
    },
    {
      "st": "play",
      "g": {
        "end": 0,
        "throwIdx": 1,
        "hammer": "y",
        "over": false,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null
      }
    },
    "A",
    null
  ],
  [
    "wrong player",
    {
      "cfg": {
        "ends": 2,
        "form": "std",
        "adv": true
      },
      "st": "play",
      "host": {
        "uid": "A"
      },
      "guest": {
        "uid": "B"
      },
      "seq": 1,
      "g": {
        "end": 0,
        "throwIdx": 0,
        "hammer": "y",
        "over": false,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null
      }
    },
    {
      "st": "play",
      "g": {
        "end": 0,
        "throwIdx": 1,
        "hammer": "y",
        "over": false,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null
      }
    },
    "B",
    "wrong_turn"
  ],
  [
    "outsider",
    {
      "cfg": {
        "ends": 2,
        "form": "std",
        "adv": true
      },
      "st": "play",
      "host": {
        "uid": "A"
      },
      "guest": {
        "uid": "B"
      },
      "seq": 1,
      "g": {
        "end": 0,
        "throwIdx": 0,
        "hammer": "y",
        "over": false,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null
      }
    },
    {
      "st": "play",
      "g": {
        "end": 0,
        "throwIdx": 1,
        "hammer": "y",
        "over": false,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null
      }
    },
    "X",
    "permission_denied"
  ],
  [
    "skipped throw",
    {
      "cfg": {
        "ends": 2,
        "form": "std",
        "adv": true
      },
      "st": "play",
      "host": {
        "uid": "A"
      },
      "guest": {
        "uid": "B"
      },
      "seq": 1,
      "g": {
        "end": 0,
        "throwIdx": 0,
        "hammer": "y",
        "over": false,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null
      }
    },
    {
      "st": "play",
      "g": {
        "end": 0,
        "throwIdx": 2,
        "hammer": "y",
        "over": false,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null
      }
    },
    "A",
    "invalid_turn"
  ],
  [
    "score tampering",
    {
      "cfg": {
        "ends": 2,
        "form": "std",
        "adv": true
      },
      "st": "play",
      "host": {
        "uid": "A"
      },
      "guest": {
        "uid": "B"
      },
      "seq": 1,
      "g": {
        "end": 0,
        "throwIdx": 0,
        "hammer": "y",
        "over": false,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null
      }
    },
    {
      "st": "play",
      "g": {
        "end": 0,
        "throwIdx": 1,
        "hammer": "y",
        "over": false,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [
            1
          ],
          "y": [
            0
          ]
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null
      }
    },
    "A",
    "invalid_turn"
  ],
  [
    "self forfeit",
    {
      "cfg": {
        "ends": 2,
        "form": "std",
        "adv": true
      },
      "st": "play",
      "host": {
        "uid": "A"
      },
      "guest": {
        "uid": "B"
      },
      "seq": 1,
      "g": {
        "end": 0,
        "throwIdx": 0,
        "hammer": "y",
        "over": false,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null
      }
    },
    {
      "st": "done",
      "g": {
        "end": 0,
        "throwIdx": 0,
        "hammer": "y",
        "over": true,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null,
        "forf": "r"
      }
    },
    "A",
    null
  ],
  [
    "opponent forfeit",
    {
      "cfg": {
        "ends": 2,
        "form": "std",
        "adv": true
      },
      "st": "play",
      "host": {
        "uid": "A"
      },
      "guest": {
        "uid": "B"
      },
      "seq": 1,
      "g": {
        "end": 0,
        "throwIdx": 0,
        "hammer": "y",
        "over": false,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null
      }
    },
    {
      "st": "done",
      "g": {
        "end": 0,
        "throwIdx": 0,
        "hammer": "y",
        "over": true,
        "md": false,
        "skins": false,
        "adv": true,
        "base": 2,
        "ends": 2,
        "spt": 8,
        "sc": {
          "r": [],
          "y": []
        },
        "names": {
          "r": "A",
          "y": "B"
        },
        "stones": [],
        "ov": null,
        "forf": "y"
      }
    },
    "A",
    "invalid_forfeit"
  ]
];
for(const [name,old,next,uid,expected] of cases)test(name,()=>assert.equal(validate(old,next,uid),expected));
