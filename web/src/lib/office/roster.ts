import type { OfficeAgent } from "./types";

/**
 * Daftar pegawai bawaan. Setelah tabel office_agents dipasang, isi tabel itu yang dipakai
 * (nama, peran, channel & link bisa diganti dari database tanpa mengubah kode); tampilan
 * karakter (look) tetap diambil dari sini per id.
 */
export const DEFAULT_ROSTER: OfficeAgent[] = [
  {
    id: "angga",
    name: "Angga",
    role: "Owner",
    roleShort: "Owner",
    room: "owner",
    channels: [],
    channelUrl: null,
    active: true,
    owner: true,
    // Jaket kulit cokelat, kaos & celana hitam, boots hitam, rambut hitam.
    // Tidak punya jam kerja: datang saat sesi Claude owner dibuka (status apa pun selain "off"), pulang saat "off".
    look: {
      avatar: "/office/avatars/angga.png",
      model: {
        url: "/office/characters/angga.glb",
        height: 2.6,
        // Berdiri & ngobrol (town hall, istirahat) = Call_Gesture; duduk di meja = Sit_and_Drink; pesta = Hip_Hop_Dance.
        clips: {
          idle: "Call_Gesture",
          walk: "Walking",
          sit: "Sit_and_Drink",
          talk: "Call_Gesture",
          dance: "Hip_Hop_Dance",
        },
        // File tidak punya transisi duduk: pinjam dari file Kira (rig Mixamo sama, pinggul diskalakan).
        borrow: {
          sit_down: { url: "/office/characters/kira.glb", clip: "Sit_to_standTransition_Female_2" },
          stand_up: { url: "/office/characters/kira.glb", clip: "Sit_to_standTransition_Female_2" },
        },
        trim: { sit_down: [0.75, 1.8], stand_up: [0.75, 1.8] },
        reverse: ["sit_down"],
      },
      skin: "#f8d0b8",
      hair: "#1d1d1d",
      hairStyle: "spiky",
      shirt: "#8a5232",
      pants: "#1f1f22",
      shoes: "#1a1a1a",
      face: { iris: "#3b2a20", stubble: true, mole: true },
      prop: "laptop",
    },
  },
  {
    id: "sarah",
    name: "Sarah",
    role: "PA pribadi owner",
    roleShort: "PA pribadi",
    room: "owner",
    channels: ["sarah-pa-pribadi"],
    channelUrl: "https://claude.ai/messages/chan_014QM5AS4q2APVTqZrbzeQ97",
    active: true,
    routine: [{ at: "07:00", task: "Cek transaksi BCA pribadi hari kemarin — hanya membaca dan melapor, tidak mencatat atau mengubah apa pun" }],
    duties: ["Urusan pribadi owner", "Personal brand Arya", "Laporan keuangan pribadi owner"],
    look: {
      avatar: "/office/avatars/sarah.png",
      model: {
        url: "/office/characters/sarah.glb",
        height: 2.5,
        // Berdiri = Hand_on_Hip_Gesture; duduk kerja = Sit_Typing; meeting & town hall = Sit_Cross_Legged;
        // bicara di panggung/lobi = Talk_with_Left_Hand_Raised; dance party = Superlove_Pop_Dance.
        clips: {
          idle: "Hand_on_Hip_Gesture",
          walk: "Walking",
          sit: "Sit_Typing___status_Kerja",
          sit_meeting: "Sit_Cross_Legged",
          talk: "Talk_with_Left_Hand_Raised",
          dance: "Superlove_Pop_Dance",
        },
        // File tidak punya transisi duduk: pinjam dari file Kira (rig Mixamo sama, pinggul diskalakan).
        borrow: {
          sit_down: { url: "/office/characters/kira.glb", clip: "Sit_to_standTransition_Female_2" },
          stand_up: { url: "/office/characters/kira.glb", clip: "Sit_to_standTransition_Female_2" },
        },
        trim: { sit_down: [0.75, 1.8], stand_up: [0.75, 1.8] },
        reverse: ["sit_down"],
      },
      skin: "#f6cfac", hair: "#d9ae74", hairStyle: "long", shirt: "#f3e6d6", pants: "#d2b48c", prop: "calendar" },
  },
  {
    id: "ara",
    name: "Ara",
    role: "PA Social Slay & community manager",
    roleShort: "PA Slay",
    // Sejak 18 Des 2026 di ruang owner (meja kanan, dekat Sarah).
    room: "owner",
    channels: ["ara-pa-slay"],
    channelUrl: "https://claude.ai/messages/chan_012wh4DnJWyeo7irpVVNgzT2",
    active: true,
    routine: [
      {
        at: "06:55",
        task: "Cek keuangan Social Slay hari kemarin — booking Ayo dicocokkan dengan activity Kuyy, BCA Bisnis, dan pembayaran Social Slay dari BCA pribadi",
      },
    ],
    duties: [
      "Siapkan activity Kuyy yang belum ada di Slay Club (venue belum ada → minta owner membuat venue dulu)",
      "Invoice, jadwal, dan daftar tugas Social Slay Club",
      "Penghubung ke channel divisi lain",
    ],
    look: {
      skin: "#f3c9a4",
      hair: "#241a1a",
      hairStyle: "long",
      shirt: "#5b3f8c",
      pants: "#1f1f24",
      prop: "calendar",
      avatar: "/office/avatars/ara.png",
      model: {
        url: "/office/characters/ara.glb",
        // GLB 18 Des: Walking basic sendiri, dua dance (dipakai bergantian saat dance party), duduk bersila
        // untuk meeting / town hall, transisi duduk sama dengan Mia.
        clips: {
          idle: "Idle_15",
          walk: "Walking",
          sit: "Sitting_Answering_Questions",
          sit_meeting: "Sit_Cross_Legged",
          dance: "dance_pop",
          dance_alt: "Not_Your_Mom",
          sit_down: "Sit_to_Stand_Transition_F",
          stand_up: "Sit_to_Stand_Transition_F",
        },
        // Bagian diam di awal/akhir transisi dibuang; turun duduk = berdiri diputar mundur.
        trim: { sit_down: [1.0, 3.4], stand_up: [1.0, 3.4] },
        reverse: ["sit_down"],
      },
    },
  },
  {
    // id tetap "dinan" (dipakai office_status & routine); nama tampil sejak Des 2026: Wanda.
    id: "dinan",
    name: "Wanda",
    role: "PA NVG",
    roleShort: "PA NVG",
    // Sejak 18 Des 2026 di ruang owner (meja kanan, dekat Sarah).
    room: "owner",
    channels: ["wanda-pa-nvg"],
    channelUrl: "https://claude.ai/messages/chan_01KXXiiYguhM595CwabhFqYz",
    active: true,
    look: {
      skin: "#f6cfb3",
      hair: "#7a3f24",
      hairStyle: "long",
      shirt: "#6b1f24",
      pants: "#1d1b1e",
      prop: "calendar",
      avatar: "/office/avatars/wanda.png",
      model: {
        url: "/office/characters/wanda.glb",
        // Kepala & rambut besar dibanding badan (proporsi chibi): diperkecil dari bawaan 2,3 supaya kepalanya
        // tampak seukuran pegawai perempuan lain.
        height: 2.1,
        // Berdiri = Listening_Gesture; duduk di meja = Chair_Sit_Idle_F; meeting & town hall = Sit_Thumbs_Up_Right; pesta = Hip_Hop_Dance_4.
        clips: {
          idle: "Listening_Gesture",
          walk: "Walking",
          sit: "Chair_Sit_Idle_F",
          sit_meeting: "Sit_Thumbs_Up_Right",
          sit_down: "Look_Back_and_Sit",
          stand_up: "Sit_to_Stand_Transition_F",
          dance: "Hip_Hop_Dance_4",
        },
        // Bagian diam di awal/akhir transisi dibuang (dari kurva pinggul) supaya langsung bergerak.
        trim: { sit_down: [0.15, 1.7], stand_up: [1.0, 3.4] },
      },
    },
  },
  {
    id: "kira",
    name: "Kira",
    role: "Konten spesialis",
    roleShort: "Konten",
    room: "operasional",
    channels: ["kira-konten-spesialis"],
    channelUrl: "https://claude.ai/messages/chan_018yHoiWxCHnotwpw7UkVLTM",
    active: true,
    look: {
      skin: "#f6d2b8",
      hair: "#e2c486",
      hairStyle: "long",
      shirt: "#1f2a55",
      pants: "#1f2a55",
      prop: "notebook",
      avatar: "/office/avatars/kira.png",
      model: {
        url: "/office/characters/kira.glb",
        // Sedikit diperbesar dari bawaan (2,3) supaya seukuran Ara & Sarah (2,75 terlihat terlalu besar).
        height: 2.5,
        // Berdiri = Idle_13; duduk di meja = Sit_focus; meeting & town hall = Sit_Cross_Legged; dance party = dance_pop.
        clips: {
          idle: "Idle_13",
          walk: "Walking",
          sit: "Sit_focus",
          sit_meeting: "Sit_Cross_Legged",
          dance: "dance_pop",
          sit_down: "Sit_to_standTransition_Female_2",
          stand_up: "Sit_to_standTransition_Female_2",
        },
        // Dari kurva pinggul: diam sampai ±0,8 dtk, berdiri penuh ±1,7 dtk. Duduk = klip yang sama diputar mundur.
        trim: { sit_down: [0.75, 1.8], stand_up: [0.75, 1.8] },
        reverse: ["sit_down"],
      },
    },
  },
  {
    id: "cindy",
    name: "Cindy",
    role: "Konten kreator & video editor",
    roleShort: "Konten kreator",
    room: "operasional",
    channels: ["cindy-konten-kreator"],
    channelUrl: "https://claude.ai/messages/chan_019AWjrLkGqHPDoLeNW13A2L",
    active: true,
    look: {
      avatar: "/office/avatars/cindy.png",
      model: {
        url: "/office/characters/cindy.glb",
        // Proporsi seperti Sarah.
        height: 2.5,
        // Duduk kerja = Chair_Sit_Idle_F; pesta = Superlove_Pop_Dance & dance_pop bergantian (seperti Ara).
        // Duduk/berdiri = Sit_to_Stand_Transition_F dipotong seperti Ara; duduk = diputar mundur.
        clips: {
          idle: "Idle_15",
          talk: "Idle_15",
          walk: "Walking",
          sit: "Chair_Sit_Idle_F",
          dance: "Superlove_Pop_Dance",
          dance_alt: "dance_pop",
          sit_down: "Sit_to_Stand_Transition_F",
          stand_up: "Sit_to_Stand_Transition_F",
        },
        trim: { sit_down: [1.0, 3.4], stand_up: [1.0, 3.4] },
        reverse: ["sit_down"],
      },
      skin: "#f5cfae",
      hair: "#e2c48f",
      hairStyle: "long",
      shirt: "#efefef",
      pants: "#2a2a2a",
      shoes: "#f5f5f5",
      glasses: true,
      prop: "tripod",
      extras: ["editor"],
    },
  },
  {
    // Menggantikan Dito (belum pernah aktif) di mejanya.
    id: "dinda",
    name: "Dinda",
    role: "Partnership",
    roleShort: "Partnership",
    room: "operasional",
    channels: ["dinda-partnership"],
    channelUrl: "https://claude.ai/messages/chan_01PqDyNej9rfW3oan2BVhDPh",
    active: true,
    look: {
      skin: "#f3cba8",
      hair: "#3a2219",
      hairStyle: "ponytail",
      shirt: "#c9707a",
      pants: "#2b2f3f",
      prop: "calendar",
      avatar: "/office/avatars/dinda.png",
      model: {
        url: "/office/characters/dinda.glb",
        // Model berkepala kecil (proporsi realistis): kepala diperbesar supaya sama chibi-nya dengan pegawai lain.
        headScale: 1.4,
        height: 2.7,
        // Blazer hitam + boots putih. Diam = Idle_7; jalan = Walking_Woman; bicara = Stand_Talking_Angry;
        // pesta = Love_You_Pop_Dance. Duduk = Sit_Cross_Legged & Sit_Cheer_with_Left_Hand bergantian.
        // File tidak punya transisi duduk: pinjam dari Kira (seperti Angga).
        clips: {
          idle: "Idle_7",
          walk: "Walking_Woman",
          talk: "Stand_Talking_Angry",
          dance: "Love_You_Pop_Dance",
          sit: "Sit_Cross_Legged",
          sit_alt: "Sit_Cheer_with_Left_Hand",
        },
        borrow: {
          sit_down: { url: "/office/characters/kira.glb", clip: "Sit_to_standTransition_Female_2" },
          stand_up: { url: "/office/characters/kira.glb", clip: "Sit_to_standTransition_Female_2" },
        },
        trim: { sit_down: [0.75, 1.8], stand_up: [0.75, 1.8] },
        reverse: ["sit_down"],
        sitAnywhere: true,
      },
    },
  },
  {
    id: "raka",
    name: "Raka",
    role: "Marketing lead",
    roleShort: "Marketing lead",
    room: "operasional",
    channels: ["raka-marketing-lead"],
    channelUrl: "https://claude.ai/messages/chan_01HXC9rSQygcUN4xGWrgPPpw",
    active: true,
    look: {
      skin: "#dba67c",
      hair: "#1b1716",
      hairStyle: "side",
      shirt: "#3b3b46",
      pants: "#22242e",
      prop: "monitors",
      avatar: "/office/avatars/raka.png",
      model: {
        url: "/office/characters/raka.glb",
        // Model berkepala kecil (proporsi realistis): kepala diperbesar supaya sama chibi-nya dengan pegawai lain.
        headScale: 1.4,
        height: 2.7,
        // Blazer houndstooth. Diam = Idle; bicara = Talk_Passionately; pesta = Joyful_Dance_with_Hand_Sway.
        // Duduk di mana pun = 4 varian bergantian acak: Sit_Cheer_with_Left_Hand (file sendiri, satu-satunya
        // klip duduknya) + Sit_and_Drink (Andy), Sit_Typing (Sarah), Sit_focus (Kira).
        // File tidak punya transisi duduk: pinjam dari Kira (seperti Angga).
        clips: {
          idle: "Idle",
          walk: "Walking",
          talk: "Talk_Passionately",
          dance: "Joyful_Dance_with_Hand_Sway",
          sit: "Sit_Cheer_with_Left_Hand",
        },
        borrow: {
          sit_alt: { url: "/office/characters/andy.glb", clip: "Sit_and_Drink" },
          sit_alt2: { url: "/office/characters/sarah.glb", clip: "Sit_Typing___status_Kerja" },
          sit_alt3: { url: "/office/characters/kira.glb", clip: "Sit_focus" },
          sit_down: { url: "/office/characters/kira.glb", clip: "Sit_to_standTransition_Female_2" },
          stand_up: { url: "/office/characters/kira.glb", clip: "Sit_to_standTransition_Female_2" },
        },
        trim: { sit_down: [0.75, 1.8], stand_up: [0.75, 1.8] },
        reverse: ["sit_down"],
        sitAnywhere: true,
        cycle: { sit: "shuffle" },
      },
    },
  },
  {
    // Di meja bekas Ara (Ara pindah ke ruang owner).
    id: "luna",
    name: "Luna",
    role: "Photo Editor",
    roleShort: "Photo editor",
    room: "operasional",
    channels: ["luna-photo-editor"],
    channelUrl: "https://claude.ai/messages/chan_012X5qT41oXxpbSbGEjApyLX",
    active: true,
    look: {
      skin: "#f6d3b6",
      hair: "#2b1d18",
      hairStyle: "bob",
      shirt: "#2f5d73",
      pants: "#1f2229",
      glasses: true,
      prop: "laptop",
      extras: ["camera"],
      avatar: "/office/avatars/luna.png",
      model: {
        url: "/office/characters/luna.glb",
        // Model berkepala kecil (proporsi realistis): kepala diperbesar supaya sama chibi-nya dengan pegawai lain.
        headScale: 1.35,
        height: 2.7,
        // Setelan olahraga pink + headphone. Diam = air_squat (permintaan owner: squat terus);
        // bicara = Talk_with_Left_Hand_on_Hip; pesta = Hip_Hop_Dance_4. Duduk di mana pun = duduk santai
        // perempuan (Chair_Sit_Idle_F, pinjam dari Cindy). Transisi duduk dari file sendiri (seperti Kira).
        clips: {
          idle: "air_squat",
          walk: "Walking",
          talk: "Talk_with_Left_Hand_on_Hip",
          dance: "Hip_Hop_Dance_4",
          sit_down: "Sit_to_standTransition_Female_2",
          stand_up: "Sit_to_standTransition_Female_2",
        },
        borrow: { sit: { url: "/office/characters/cindy.glb", clip: "Chair_Sit_Idle_F" } },
        trim: { sit_down: [0.75, 1.8], stand_up: [0.75, 1.8] },
        reverse: ["sit_down"],
        sitAnywhere: true,
      },
    },
  },
  {
    id: "nadia",
    name: "Nadia",
    role: "Product Manager",
    roleShort: "PM",
    room: "produk",
    channels: ["nadia-product-manager"],
    channelUrl: "https://claude.ai/messages/chan_01WDTmjSoYHrHeAuMLGfhDPD",
    active: true,
    look: {
      avatar: "/office/avatars/nadia.png",
      model: {
        url: "/office/characters/nadia.glb",
        // Model berkepala kecil (proporsi realistis): kepala diperbesar supaya sama chibi-nya dengan pegawai lain.
        headScale: 1.4,
        // Kaki panjang & ramping (seperti Putri) → tinggi sama.
        height: 2.75,
        // Duduk di mana pun (meja, meeting, town hall, owner, kafe) = 4 varian bergantian acak: 2 dari file sendiri
        // (Sit_Cross_Legged, Sitting_Clap) + Chair_Sit_Idle_F (Cindy) + Sit_Typing (Sarah).
        // Diam = Idle_15 (Cindy); bicara = Talk_with_Left_Hand_Raised (Sarah); jalan = Walking_Woman;
        // pesta = Cherish_Pop_Dance & Squat_Stance bergantian. Duduk/berdiri = Sit_to_Stand_Transition_F sendiri.
        borrow: {
          idle: { url: "/office/characters/cindy.glb", clip: "Idle_15" },
          talk: { url: "/office/characters/sarah.glb", clip: "Talk_with_Left_Hand_Raised" },
          sit_alt2: { url: "/office/characters/cindy.glb", clip: "Chair_Sit_Idle_F" },
          sit_alt3: { url: "/office/characters/sarah.glb", clip: "Sit_Typing___status_Kerja" },
        },
        clips: {
          walk: "Walking_Woman",
          sit: "Sit_Cross_Legged",
          sit_alt: "Sitting_Clap",
          dance: "Cherish_Pop_Dance",
          dance_alt: "Squat_Stance",
          sit_down: "Sit_to_Stand_Transition_F",
          stand_up: "Sit_to_Stand_Transition_F",
        },
        trim: { sit_down: [1.0, 3.4], stand_up: [1.0, 3.4] },
        reverse: ["sit_down"],
        sitAnywhere: true,
        cycle: { sit: "shuffle" },
      },
      skin: "#f1c9a8",
      hair: "#1c1715",
      hairStyle: "long",
      shirt: "#26262b",
      pants: "#1e1e22",
      shoes: "#111111",
      prop: "laptop",
      extras: ["album"],
    },
  },
  {
    // Karakter Angga yang lama.
    id: "andy",
    name: "Andy",
    role: "Product designer",
    roleShort: "Product designer",
    room: "produk",
    channels: ["andy-product-designer"],
    channelUrl: "https://claude.ai/messages/chan_01Vac2N8SgK4mx9U9i3UHNGP",
    active: true,
    look: {
      avatar: "/office/avatars/andy.png",
      model: {
        url: "/office/characters/andy.glb",
        // Proporsi ramping (seperti Mia & Kira) → diperbesar supaya seukuran Ara & Sarah.
        height: 2.7,
        // Jalan = Walking; duduk di meja = Sit_and_Drink; bicara = Talk_with_Right_Hand_Open; pesta = Hip_Hop_Dance_3.
        clips: {
          idle: "Idle_9",
          walk: "Walking",
          sit: "Sit_and_Drink",
          talk: "Talk_with_Right_Hand_Open",
          dance: "Hip_Hop_Dance_3",
          sit_down: "Sit_to_standTransition_Female_2",
          stand_up: "Sit_to_standTransition_Female_2",
        },
        // Dari kurva pinggul: diam sampai ±0,8 dtk, berdiri penuh ±1,7 dtk. Duduk = klip yang sama diputar mundur.
        trim: { sit_down: [0.75, 1.8], stand_up: [0.75, 1.8] },
        reverse: ["sit_down"],
      },
      skin: "#f8d0b8",
      hair: "#1d1d1d",
      hairStyle: "spiky",
      shirt: "#2e2e2e",
      pants: "#1f1f22",
      shoes: "#f2f2f2",
      shortSleeves: true,
      face: { iris: "#3b2a20", stubble: true, mole: true },
      prop: "tablet",
    },
  },
  {
    id: "steve",
    name: "Steve",
    role: "Tech Lead",
    roleShort: "Tech Lead",
    room: "development",
    channels: ["steve-tech-lead"],
    channelUrl: "https://claude.ai/messages/chan_01EcFfXwYupAGTbM1qSWKzTB",
    active: true,
    look: {
      avatar: "/office/avatars/steve.png",
      model: {
        url: "/office/characters/steve.glb",
        // Proporsi sama dengan Andy → tinggi sama.
        height: 2.7,
        // Jalan = Stage_Walk (gaya jalan khas; dipotong satu siklus langkah yang paling nyambung, dikunci di tempat,
        // diputar 1,85× supaya langkahnya pas dengan laju jalan kantor 2,7/dtk — klip aslinya ±1,46/dtk). Ngobrol = Idle_12. Dance party = rangkaian 3 punch combo berurutan.
        // Transisi duduk/berdiri dipinjam dari Kira (rig Mixamo sama), seperti Andy & Angga.
        borrow: {
          sit_down: { url: "/office/characters/kira.glb", clip: "Sit_to_standTransition_Female_2" },
          stand_up: { url: "/office/characters/kira.glb", clip: "Sit_to_standTransition_Female_2" },
        },
        clips: {
          idle: "Idle_12",
          talk: "Idle_12",
          walk: "Stage_Walk",
          sit: "Sit_and_Drink",
          dance: "Punch_Combo",
          dance_alt: "Punch_Combo_1",
          dance_alt2: "Punch_Combo_4",
        },
        trim: { walk: [2.233, 3.367], sit_down: [0.75, 1.8], stand_up: [0.75, 1.8] },
        speed: { walk: 1.85 },
        inPlace: ["dance", "dance_alt", "dance_alt2"],
        cycle: { dance: "chain" },
        reverse: ["sit_down"],
      },
      skin: "#f1c8a6",
      hair: "#8a5a35",
      hairStyle: "side",
      shirt: "#1e1e20",
      pants: "#6b4128",
      shoes: "#1a1a1a",
      shortSleeves: true,
      face: { iris: "#4a2e1c", stubble: true },
      // Tech Lead: dua monitor besar di rak kayu.
      prop: "dual_monitor",
    },
  },
  {
    // Aturan lengkap ada di channel Claude Duet arif-developer. Atasan: Steve (Tech Lead).
    id: "arif",
    name: "Arif",
    role: "Developer",
    roleShort: "Developer",
    room: "development",
    channels: ["arif-developer"],
    channelUrl: "https://claude.ai/messages/chan_018MoagZhnnuVKmMpjcmcTUf",
    active: true,
    duties: [
      "Mengerjakan tiket dari Steve lewat Claude Code (/fitur)",
      "Review, smoke test & simplify wajib lulus sebelum push",
      "Push branch & PR draft setelah izin owner, lalu kabari Steve",
    ],
    look: {
      avatar: "/office/avatars/arif.png",
      extras: ["coffee"],
      model: {
        url: "/office/characters/arif.glb",
        // Proporsi mirip Angga (kepala besar) → tinggi sama.
        height: 2.6,
        // File tidak punya idle berdiri: pinjam Idle_12 Steve. Transisi duduk/berdiri dipinjam dari Kira.
        borrow: {
          idle: { url: "/office/characters/steve.glb", clip: "Idle_12" },
          sit_down: { url: "/office/characters/kira.glb", clip: "Sit_to_standTransition_Female_2" },
          stand_up: { url: "/office/characters/kira.glb", clip: "Sit_to_standTransition_Female_2" },
        },
        clips: {
          walk: "Walking",
          sit: "Sitting_Answering_Questions",
          talk: "Talk_with_Right_Hand_Open",
          dance: "Denim_Pop_Dance",
        },
        trim: { sit_down: [0.75, 1.8], stand_up: [0.75, 1.8] },
        reverse: ["sit_down"],
      },
      skin: "#f3cfb0",
      hair: "#1f1a18",
      hairStyle: "short",
      shirt: "#b98a80",
      pants: "#26262a",
      shoes: "#f2f2f2",
      glasses: true,
      face: { iris: "#5a3a24" },
    },
  },
  {
    id: "putri",
    name: "Putri",
    role: "QA Engineer",
    roleShort: "QA Engineer",
    room: "development",
    channels: ["putri-qa-engineer"],
    channelUrl: "https://claude.ai/messages/chan_016nTubxEF8eZ63ewhbwttQC",
    active: true,
    look: {
      avatar: "/office/avatars/putri.png",
      model: {
        url: "/office/characters/putri.glb",
        // Model berkepala kecil (proporsi realistis): kepala diperbesar supaya sama chibi-nya dengan pegawai lain.
        headScale: 1.35,
        // Kaki panjang & ramping (seperti Mia) → tinggi disamakan.
        height: 2.75,
        // Diam = Hand_on_Hip_Gesture; bicara = Talk_with_Left_Hand_on_Hip; jalan = Walking_Woman; pesta = Pop_Dance_LSA2.
        // Duduk di meja: Sit_Cross_Legged & Sit_Thumbs_Up_Right bergantian; meeting = Sit_Cross_Legged.
        // Transisi duduk/berdiri dipinjam dari Cindy (Sit_to_Stand_Transition_F, dipotong seperti Ara).
        borrow: {
          sit_down: { url: "/office/characters/cindy.glb", clip: "Sit_to_Stand_Transition_F" },
          stand_up: { url: "/office/characters/cindy.glb", clip: "Sit_to_Stand_Transition_F" },
        },
        clips: {
          idle: "Hand_on_Hip_Gesture",
          talk: "Talk_with_Left_Hand_on_Hip",
          walk: "Walking_Woman",
          sit: "Sit_Cross_Legged",
          sit_alt: "Sit_Thumbs_Up_Right",
          sit_meeting: "Sit_Cross_Legged",
          dance: "Pop_Dance_LSA2",
        },
        trim: { sit_down: [1.0, 3.4], stand_up: [1.0, 3.4] },
        reverse: ["sit_down"],
      },
      skin: "#f3d0b4",
      hair: "#231915",
      hairStyle: "long",
      shirt: "#1d1d20",
      pants: "#b8834a",
      shoes: "#1a1a1a",
      glasses: true,
      prop: "laptop",
      extras: ["tumbler"],
    },
  },
];


/**
 * Mia, resepsionis lobi (bukan pegawai AI, tidak ada di office_agents): datang 06.00, pulang 18.00.
 * Lebih banyak di lobi, sesekali keliling kantor; saat dance party catwalk di town hall.
 */
export const MIA = {
  id: "mia",
  name: "Mia",
  role: "Resepsionis",
  arrive: 6 * 60,
  leave: 18 * 60,
  look: {
    skin: "#f6cfb3",
    hair: "#7a4a2c",
    hairStyle: "bun",
    shirt: "#f4f1ea",
    pants: "#1d2a5a",
    avatar: "/office/avatars/mia.png",
    model: {
      url: "/office/characters/mia.glb",
      // Proporsi Mia lebih ramping (kepala ±0,61 dari tinggi model, Ara/Sarah ±0,74): diperbesar ±20% supaya
      // kepala & badannya tampak seukuran Angga, Ara & Sarah (bawaan 2,3).
      height: 2.5,
      clips: {
        idle: "Idle_15",
        walk: "Walking",
        sit: "Chair_Sit_Idle_F",
        hip: "Hand_on_Hip_Gesture",
        confused: "Confused_Scratch",
        catwalk: "catwalk_dance",
        dance_pop: "dance_pop",
        dance_bubble: "Bubble_Dance",
        sit_down: "Sit_to_Stand_Transition_F",
        stand_up: "Sit_to_Stand_Transition_F",
      },
      // Bagian diam di awal/akhir transisi dibuang; turun duduk = berdiri diputar mundur.
      trim: { sit_down: [1.0, 3.4], stand_up: [1.0, 3.4] },
      reverse: ["sit_down"],
    },
  } satisfies OfficeAgent["look"],
};
