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

import {canJoin,scoreStones} from '../src/match-policy.mjs';
const room={v:2,st:'open',host:{uid:'A',accountId:1,elo:1100},cfg:{rated:true,queue:true}};
test('rated matchmaking and target restriction',()=>{assert.equal(canJoin(room,'B',2,1200),true);assert.equal(canJoin(room,'A',2,1200),false);assert.equal(canJoin(room,'B',null,1200),false);assert.equal(canJoin(room,'B',2,1400),false);assert.equal(canJoin({...room,targetUid:'C'},'B',2,1200),false);});
test('score from reported stones',()=>{assert.deepEqual(scoreStones([{team:'r',x:28.35,y:0},{team:'y',x:28.35,y:1}]),{team:'r',n:1});assert.deepEqual(scoreStones([]),{team:null,n:0});});

test('direct challenge only invited account',()=>{assert.equal(canJoin({...room,targetAccount:2},'B',2,1200),true);assert.equal(canJoin({...room,targetAccount:3},'B',2,1200),false);});

const standard=cases[2][1];
test('last stone and verified points',()=>{const old={...standard,g:{...standard.g,throwIdx:15}};const g={...old.g,throwIdx:16,sc:{r:[1],y:[0]},stones:[{id:1,team:'r',x:28.35,y:0}],ov:'Ende 1',hammer:'y'};assert.equal(validate(old,{st:'play',g},'B'),null);assert.equal(validate(old,{st:'play',g:{...g,sc:{r:[2],y:[0]}}},'B'),'invalid_score');assert.equal(validate({...old,g},{st:'play',g:{...g,end:1,throwIdx:0,ov:null,stones:[]}},'A'),null);});
