# Overview in pictures

The decided structure so far, drawn. Terms are defined in the [glossary](../GLOSSARY.md); reasons are in the [ADRs](adr/).

## The dev map

Where OwnStudio's development stands: the [dev map](https://github.com/luizvilla/Theia/issues/17) (round 26), drawn from the tracker by [tools/devmap](../tools/devmap/README.md) into the map issue and here.

<!-- devmap:diagram:start -->
```mermaid
flowchart LR
  classDef done fill:#d3f9d8,stroke:#2b8a3e,color:#1b4332
  classDef open fill:#d0ebff,stroke:#1c7ed6,color:#0b3d6e
  classDef blocked fill:#ffe8cc,stroke:#e8590c,color:#5c2b00
  classDef wip fill:#f3d9fa,stroke:#ae3ec9,color:#4a1259
  classDef stale fill:#ffe3e3,stroke:#e03131,color:#5c0a0a,stroke-width:3px
  classDef fog fill:#f1f3f5,stroke:#868e96,color:#495057,stroke-dasharray:5 5
  classDef dest fill:#343a40,stroke:#000,color:#fff,font-weight:bold

  DEST(["🎯 OwnStudio 2.0 built through slice 5,<br/>accepted on the bench, PhD trial run"]):::dest

  subgraph Before["Done before the map"]
    D1["✓ Steps 1–4<br/>OwnStudio 1.0"]:::done
    D2["✓ Slice 0 · paper<br/>SPEC 2.0, ADRs, storyboards"]:::done
    D3["✓ Slice 1 · U1–U19"]:::done
    D4["✓ Fixes F1–F20<br/>after the 11-19 trial"]:::done
  end

  subgraph Upkeep["Map upkeep"]
    N18["✓ #18 Dev map tooling"]:::done
    N44["✓ #44 Move plan.md status<br/>onto the map"]:::done
    N45["#45 Back-fill done units<br/>(after slice 5)"]:::open
  end

  subgraph Skills["Dev skills"]
    N22["✓ #22 Dev skills<br/>inventory"]:::done
    N27["👤 #27 Choose which<br/>dev skills to write"]:::open
    FS["dev skill builds"]:::fog
  end

  subgraph S1["Milestone A · slice 1 accepted"]
    N19["✓ #19 F20 checked<br/>on the bench"]:::done
    N20["✓ #20 F14 leftovers"]:::done
    N50["✓ #50 Cancelled token<br/>thrown on restore"]:::done
    N21["✓ #21 Agent SDK<br/>licence"]:::done
    N23["✓ #23 Power and<br/>agent shells"]:::done
    N51["✓ #51 Claude Code sandboxed<br/>in the AI tab"]:::done
    N52["✓ #52 No sandbox-escape<br/>advice"]:::done
    N24["✓ #24 Pulsim<br/>exact-edges fix"]:::done
    N46["✓ #46 Agent extensions<br/>installed by users"]:::done
    N25["✓ #25 Slice 1 rulings"]:::done
    N47["✓ #47 Agents installed<br/>on first use"]:::done
    N49["👤 #49 Signing in<br/>without a terminal"]:::open
    N55["✓ #55 Bench checklist<br/>for the retest"]:::done
    N56["✓ #56 Says when it cannot<br/>watch files"]:::done
    N26["✓ #26 Slice 1 retest:<br/>nine steps"]:::done
    N57["✓ #57 Canvas edits<br/>and undo"]:::done
    N58["✓ #58 Incremental builds"]:::done
    N59["✓ #59 No stale editor<br/>after an example"]:::done
    N60["✓ #60 Reports rendered"]:::done
    N61["✓ #61 1.0 leftovers<br/>out of the Lab"]:::done
    N62["✓ #62 Code workbench fixes"]:::done
    N63["✓ #63 Inside view arrows"]:::done
    N64["✓ #64 Wording and<br/>display fixes"]:::done
    N65["✓ #65 Power token explained,<br/>simulator command"]:::done
    N66["✓ #66 Timeline storyboard"]:::done
    N67["✓ #67 Timeline icons<br/>and fork mark"]:::done
    N68["✓ #68 Slice 1 acceptance:<br/>automated run"]:::done
  end

  subgraph Spec["Specifications"]
    N28["✓ #28 Specify slice 2"]:::done
    N29["✓ #29 Specify slice 3a<br/>the Lab"]:::done
    N85["✓ #85 Specify slice 3b<br/>libraries, sharing"]:::done
    N30["👤 #30 Specify slice 4"]:::wip
    N104["👤 #104 Widgets for slow code:<br/>what modular brings"]:::open
    N97["✓ #97 Blockly for<br/>the firmware?"]:::done
    F4["slice 4 build units"]:::fog
  end

  subgraph S2["Slice 2 · canvas and code, three curves"]
    S2_done["✓ Slice 2 · canvas and code, three curves<br/>17 tickets done"]:::done
  end

  subgraph S3A["Slice 3a · the Lab"]
    N86["✓ #86 W0 Blockly spike:<br/>the block look"]:::done
    N87["✓ #87 W1 Reading loop"]:::done
    N88["✓ #88 W2 The live bar"]:::done
    N89["✓ #89 W3 Serial link,<br/>classic examples"]:::done
    N90["✓ #90 W4 Blockly sequences"]:::done
    N91["✓ #91 W5 Instrument drivers"]:::done
    N95["⏳🔨👤 #95 W9 Calibration metadata<br/>in Core (PR)"]:::stale
    N92["✓ #92 W6 Calibrate sensors"]:::done
    N93["✓ #93 W7 Requirement badges"]:::done
    N94["✓ #94 W8 The run guard"]:::done
    N99["✓ #99 Interface and code<br/>in step?"]:::done
    N100["✓ #100 W11 The code reading"]:::done
    N101["✓ #101 W12 Serial commands<br/>both ways"]:::done
    N102["✓ #102 W13 Serial capture"]:::done
    N103["✓ #103 W14 Names across panels"]:::done
    N117["🔨 #117 W15 Shorter Lab and<br/>calibration screens"]:::wip
    N118["🔨 #118 W16 Core's safety faults<br/>in the Lab"]:::wip
    N119["✓ #119 Fix: passed when<br/>only recorded"]:::done
    N120["✓ #120 Fix: new sequence<br/>blocks as rows"]:::done
    N121["✓ #121 W17 Spinning OwnTech<br/>logo while waiting"]:::done
    N122["🔨 #122 W18 Sensor calibration<br/>as tiles"]:::wip
    N96["✓ #96 W10 Slice 3a acceptance"]:::done
  end

  subgraph S3B["Slice 3b · libraries, updates, sharing"]
    N109["✓ #109 L1 Pins and Libraries"]:::done
    N110["✓ #110 L2 Updates"]:::done
    N111["✓ #111 L3 Sign-in and Sharing"]:::done
    N112["✓ #112 L4 People and<br/>the gallery"]:::done
    N113["✓ #113 L5 Get them"]:::done
    N114["✓ #114 L6 Edit a library,<br/>Propose to OwnTech"]:::done
    N116["👤 #116 GitHub OAuth app<br/>(Luiz)"]:::open
    N115["🔨👤 #115 L7 Slice 3b acceptance"]:::blocked
  end

  subgraph S5["Slice 5 · timing on the Spin"]
    N31["🔨 #31 T1 Spin API probes"]:::blocked
    N32["🔨 #32 T2 Timing check"]:::blocked
    N33_38["🔨 #33–#38 T3–T8<br/>gauge, tab, CodeLens,<br/>dots, restore, agent recipe"]:::blocked
    N98["🔨 #98 T9 Blocks view<br/>(pilot)"]:::blocked
    N39["🔨 #39 Examples<br/>on ThingSet"]:::blocked
    N40["👤 #40 Slice 5 accepted<br/>on the bench"]:::blocked
  end

  subgraph Trial["PhD trial"]
    N41["👤 #41 Bench accuracy<br/>before students"]:::blocked
    N42["👤 #42 Trial protocol"]:::blocked
    N43["👤 #43 Tutorial on 2.0"]:::blocked
    N53["🔨 #53 Simulator on<br/>Pulsim 2.1.0"]:::open
    N54["🔨 #54 Python shipped<br/>with OwnStudio"]:::blocked
    FT["trial build work"]:::fog
  end

  N18 --> N44
  N22 --> N27
  N19 --> N26
  N20 --> N26
  N21 --> N25
  N23 --> N26
  N51 --> N26
  N24 --> N26
  N24 --> N53
  N46 --> N25
  N25 --> N47
  N47 --> N49
  N47 --> N26
  N55 --> N26
  N26 --> N28
  N57 --> N68
  N58 --> N68
  N59 --> N68
  N60 --> N68
  N61 --> N68
  N62 --> N68
  N63 --> N68
  N64 --> N68
  N65 --> N68
  N66 --> N67
  N67 --> N68
  N68 --> S2_done
  N28 --> N29
  N28 --> S2_done
  N29 --> N30
  N30 --> N31
  N30 --> N39
  N86 --> N90
  N87 --> N88
  N87 --> N89
  N88 --> N90
  N88 --> N94
  N89 --> N96
  N90 --> N97
  N90 --> N91
  N91 --> N92
  N95 --> N96
  N92 --> N117
  N92 --> N96
  N93 --> N96
  N94 --> N96
  N99 --> N30
  N99 --> N96
  N100 --> N101
  N101 --> N102
  N102 --> N103
  N103 --> N96
  N109 --> N110
  N109 --> N111
  N110 --> N113
  N111 --> N112
  N111 --> N114
  N112 --> N113
  N113 --> N115
  N114 --> N115
  N116 --> N115
  N31 --> N32
  N32 --> N33_38
  N33_38 --> N98
  N98 --> N40
  N39 --> N40
  N40 --> N41
  N40 --> N42
  N40 --> N43
  N53 --> N54
  N54 --> N41
  D4 --> N19
  D4 --> N20
  N27 -.-> FS
  N46 -.-> N23
  N46 -.-> N28
  N28 -.-> S2_done
  S2_done -.-> N86
  N29 -.-> N86
  N29 -.-> N87
  N85 -.-> N109
  N30 -.-> F4
  N88 -.-> N31
  N97 -.-> N98
  N41 -.-> FT
  N42 -.-> FT
  N43 -.-> FT
  N40 --> DEST
  FT -.-> DEST
```

<sub>Green done · blue takeable · purple in progress · orange blocked · red ⏳ stale (3 days without activity) · grey dashed fog · 🔨 build · 🔎 research · 👤 can't move without Luiz.</sub>
<!-- devmap:diagram:end -->

## Three workbenches, one converter project

Like the pages of a video editor that all edit one timeline, the three workbenches are views of the same converter project ([ADR 0002](adr/0002-one-shared-converter-project.md)).

```mermaid
flowchart TB
  CP[("Converter project<br/>requirements · blocks · plant model ·<br/>control code · test procedures · test records")]
  D["Design<br/>requirements, estimation,<br/>control design<br/>(no firmware runs)"]
  C["Code<br/>firmware for the control block<br/>(C++, AI-assisted)"]
  L["Lab<br/>test procedures run the firmware<br/>on a target, file test records<br/>(Python, AI-assisted)"]
  D <--> CP
  C <--> CP
  L <--> CP
  D -- "requirements become pass criteria" --> L
  L -- "measurements return to design" --> D
```

## Simulation is a target

The Lab runs the same test procedure against different targets ([ADR 0003](adr/0003-simulation-is-a-target-not-a-workbench.md)).

```mermaid
flowchart LR
  TP["Test procedure"] --> SW{Target}
  SW -- simulator --> S["Pulsim: plant model +<br/>firmware block (controlStep)"]
  SW -- board --> B["Spin + Twist on the bench<br/>+ instruments"]
  S --> TR["Test record"]
  B --> TR
  TR --> CMP["Requirement vs simulation vs measurement"]
```

## The five converter blocks and the environment

Boundaries as decided in round 2 (see the [glossary](../GLOSSARY.md) and Luiz's [reference drawing](images/five-blocks-reference.png)). Thick arrows carry energy, thin arrows carry signals, dotted arrows are auxiliary supply.

```mermaid
flowchart LR
  subgraph ENV1["Environment"]
    SRC["supply / battery / grid<br/>(or its model)"]
  end
  subgraph CONV["Converter"]
    subgraph PWR["Power side · power ground"]
      P["Power<br/>switches, filters, fuses/relays/PTCs,<br/>connectors, thermal, hot side of sensors"]
    end
    subgraph BR["Bridge blocks · an isolation barrier can only cross here"]
      M["Measurement<br/>conditioning, amplification<br/>up to the controller pin"]
      D["Driver<br/>PWM to gate, bootstrap or not,<br/>switch-dependent"]
      A["Auxiliary power supply (feeder)<br/>auto-start, filtering, protection"]
    end
    subgraph DIG["Controller side · digital ground"]
      C["Controller<br/>MCU, ADCs, comms, PWM,<br/>relay and trip commands"]
    end
  end
  subgraph ENV2["Environment"]
    LOAD["load / battery / grid<br/>(or its model)"]
    EXT["outside world<br/>(PC, instruments, networks)"]
  end
  SRC <==>|"power port"| P <==>|"power port"| LOAD
  P -- signals --> M --> C -- PWM --> D -- gate --> P
  C <-- data --> EXT
  P ==> A
  A -.-> M
  A -.-> C
  A -.-> D
```

The isolation barrier is not drawn as a line: it is recorded as whether each bridge block is isolated, and with which insulation class. Power ports carry energy in either direction; their voltage side (high or low) is a property, not a name. On the Twist the ports are HIGH, LOW1 and LOW2.
