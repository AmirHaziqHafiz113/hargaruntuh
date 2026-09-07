import type { Dictionary } from "./types";

/**
 * Bahasa Melayu — natural Malaysian usage, not overly formal. Offered only
 * to visitors from Malaysia (alongside English, which stays the default —
 * see src/i18n/config.ts).
 */
export const ms: Dictionary = {
  common: {
    searchLabel: "Cari deal",
    searchPlaceholder: "Cari produk, jenama atau kedai…",
    applyFilters: "Guna Filter",
    clearFilters: "Kosongkan Filter",
    sortBy: "Susun Ikut",
    previous: "Sebelum",
    next: "Seterusnya",
    pageOf: (page, totalPages) => `Halaman ${page} daripada ${totalPages}`,
    save: "Jimat",
    view: "Lihat",
    cheapest: "Termurah",
    yes: "Ya",
    no: "Tidak",
    options: (count) => (count === 1 ? "1 pilihan" : `${count} pilihan`),
    marketplaceCount: (count) => `${count} marketplace`,
    loadingError: "Tidak dapat dimuatkan buat masa ini. Sila cuba lagi sebentar lagi.",
    noLimit: "Tiada had",
    homeLinkLabel: (siteName) => `${siteName} — laman utama`,
    all: "Semua",
    filters: "Filter",
    closeFilters: "Tutup filter",
    activeFilterCount: (count) => (count === 1 ? "1 filter digunakan" : `${count} filter digunakan`),
  },

  nav: {
    deals: "Tawaran",
    products: "Produk",
    categories: "Kategori",
    trending: "Trending",
    howItWorks: "Cara Ia Berfungsi",
    mainNavLabel: "Navigasi utama",
    mainNavMobileLabel: "Navigasi utama (mudah alih)",
  },

  languageSwitcher: {
    label: "Bahasa",
    englishLabel: "English",
    malayLabel: "Bahasa Melayu",
    chineseLabel: "中文",
  },

  footer: {
    description:
      "Kami kumpul tawaran dan penurunan harga dari kedai online supaya anda tak bayar harga penuh.",
    copyright: (year, name) => `© ${year} ${name}. Hak cipta terpelihara.`,
    priceDisclaimer: "Harga adalah anggaran dan boleh berubah pada bila-bila masa di kedai asal.",
    dealsGroupTitle: "Tawaran",
    trendingDeals: "Tawaran Trending",
    biggestPriceDrops: "Penurunan Harga Terbesar",
    latestDeals: "Tawaran Terbaru",
    categoriesLink: "Kategori",
    aboutGroupTitle: "Tentang Kami",
    howItWorks: "Cara Ia Berfungsi",
    aboutUs: "Tentang Kami",
    contactUs: "Hubungi Kami",
    legalGroupTitle: "Legal",
    termsOfUse: "Terma Penggunaan",
    privacyPolicy: "Dasar Privasi",
    affiliateDisclosure: "Pendedahan Afiliat",
    affiliateDisclosureText: "Cheapskit mungkin memperoleh komisen apabila anda membeli melalui pautan kami.",
  },

  home: {
    heroBadge: "Cari tawaran dengan lebih bijak",
    heroTitle: "Jangan Bayar Harga Penuh",
    heroTitleHighlight: "Lagi.",
    heroSubtitle:
      "Cari tawaran, penurunan harga dan promosi terbaik dari kedai online — semua dalam satu tempat.",
    heroCtaPrimary: "Cari Tawaran",
    heroCtaSecondary: "Lihat Trending",
    comingSoon: (marketplaceNames) => `Akan datang: ${marketplaceNames} & kedai online yang lain.`,
    howItWorksTitle: (siteName) => `Cara ${siteName} Berfungsi`,
    howItWorksDescription: "Tiga langkah mudah, tiada kerja tambahan untuk anda.",
    step1Title: "Kami pantau harga",
    step1Body: "Harga dari kedai online disemak berterusan supaya penurunan harga sebenar tak terlepas.",
    step2Title: "Kami sahkan diskaun",
    step2Body: "Harga semasa dibanding dengan sejarah harga sebenar. Diskaun palsu tak layak masuk senarai.",
    step3Title: "Anda beli pada harga sebenar",
    step3Body: "Klik terus ke kedai asal, lengkap dengan harga semasa dan jumlah jimat anda.",
    categoriesTitle: "Kategori Popular",
    categoriesDescription: "Terus lompat ke kategori yang anda cari.",
    trendingTitle: "Tawaran Trending",
    trendingDescription: "Tawaran dengan skor tertinggi hari ini.",
    trendingAction: "Semua trending",
    priceDropsTitle: "Penurunan Harga Terbesar",
    priceDropsDescription: "Potongan paling dalam berbanding harga sebelum ini.",
    priceDropsAction: "Semua penurunan harga",
    latestDealsTitle: "Tawaran Terbaru",
    latestDealsDescription: "Baru dikesan — dikemas kini sepanjang hari.",
    loadMoreDeals: "Muat lagi tawaran",
    marketplacesTitle: "Layari Marketplace",
    marketplacesDescription: "Terus ke tawaran dari satu kedai.",
    featuredBadge: "Pilihan",
    dealCount: (count) => `${count} tawaran`,
    emptyDeals: (siteName) => `Belum ada tawaran aktif sekarang. ${siteName} sedang memantau perubahan harga.`,
    errorDeals: "Tawaran tidak dapat dimuatkan buat masa ini. Sila cuba lagi sebentar lagi.",
  },

  categories: {
    electronics: { name: "Elektronik", description: "Telefon, laptop, audio" },
    "home-living": { name: "Rumah & Kediaman", description: "Perabot, dapur, hiasan" },
    beauty: { name: "Kecantikan", description: "Skincare, makeup, wangian" },
    fashion: { name: "Fesyen", description: "Pakaian, kasut, beg" },
    gaming: { name: "Gaming", description: "Konsol, PC, aksesori" },
    appliances: { name: "Perkakas", description: "Peti sejuk, mesin basuh" },
    "baby-kids": { name: "Bayi & Kanak-kanak", description: "Lampin, susu, mainan" },
    automotive: { name: "Automotif", description: "Aksesori kereta, motor" },
  },

  deals: {
    pageTitle: "Semua Tawaran",
    marketplace: "Marketplace",
    allMarketplaces: "Semua Marketplace",
    category: "Kategori",
    allCategories: "Semua Kategori",
    minDiscountPercent: "Diskaun Min. (%)",
    minPrice: "Harga Min. (RM)",
    maxPrice: "Harga Maks. (RM)",
    sortTrending: "Trending",
    sortBiggestDrop: "Potongan Terbesar",
    sortLowestPrice: "Harga Terendah",
    sortHighestPrice: "Harga Tertinggi",
    sortNewest: "Terbaru",
    resultCount: (from, to, total) => `Menunjukkan ${from}–${to} daripada ${total} tawaran`,
    emptyDefault: "Belum ada tawaran aktif sekarang. Kami sedang memantau perubahan harga.",
    emptyFiltered: "Tiada tawaran yang sepadan dengan filter ini.",
    errorLoading: "Tawaran tidak dapat dimuatkan buat masa ini. Sila cuba lagi sebentar lagi.",
  },

  products: {
    pageTitle: "Produk Dalam Tawaran",
    pageDescription: (siteName) => `Produk yang sedang dalam tawaran sekarang, dijejak oleh ${siteName} di kedai atas talian yang disokong.`,
    category: "Kategori",
    allCategories: "Semua Kategori",
    marketplace: "Marketplace",
    allMarketplaces: "Semua Marketplace",
    sortNewest: "Terbaru",
    sortName: "Nama A-Z",
    sortLowestPrice: "Harga Terendah",
    sortHighestPrice: "Harga Tertinggi",
    sortBestDeal: "Tawaran Terbaik",
    resultCount: (from, to, total) => `Menunjukkan ${from}–${to} daripada ${total} produk`,
    emptyDefault: "Tiada produk dalam tawaran buat masa ini. Kami sedang memantau penurunan harga.",
    emptyFiltered: "Tiada produk tawaran yang sepadan dengan filter ini.",
  },

  search: {
    pageTitle: "Cari Produk",
    promptDefault: "Taip nama produk, jenama atau kedai untuk mula mencari.",
    promptWithQuery: (query) => `Hasil carian untuk "${query}"`,
    inputLabel: "Cari",
    inputPlaceholder: "Cari produk, jenama atau kedai…",
    submit: "Cari",
    sortRelevance: "Paling Relevan",
    sortLowestPrice: "Harga Terendah",
    sortHighestPrice: "Harga Tertinggi",
    sortNewest: "Terbaru",
    resultCount: (from, to, total) => `Menunjukkan ${from}–${to} daripada ${total} produk`,
    promptEmptyState: "Masukkan kata kunci untuk mula mencari produk.",
    noResults: (query) => `Tiada produk dijumpai untuk "${query}". Cuba kata kunci lain atau lihat semua tawaran aktif.`,
    suggestionsIntro: "Cuba layari sebaliknya:",
    errorLoading: "Tidak dapat dimuatkan buat masa ini. Sila cuba lagi sebentar lagi.",
    metaTitleDefault: "Cari Produk & Tawaran",
    metaDescriptionDefault: (siteName) => `Cari produk dan tawaran aktif dari kedai online di ${siteName}.`,
    metaTitleWithQuery: (query) => `Hasil Carian ${query}`,
    metaDescriptionWithQuery: (query, siteName) =>
      `Hasil carian untuk "${query}" — harga semasa, tawaran aktif dan pilihan marketplace di ${siteName}.`,
  },

  productDetail: {
    metaTitleSuffix: "Harga & Tawaran",
    priceHistoryHeading: "Sejarah Harga",
    priceOptionsHeading: "Pilihan Harga",
    priceOptionsDescription: (siteName) => `Semua harga aktif yang dikesan ${siteName} untuk produk ini.`,
    noActiveSeller: "Tiada penjual aktif buat masa ini untuk produk ini.",
    beforeThisPrice: "Sebelum ini",
    savedAmount: "Jimat",
    dealScoreLabel: "Skor Tawaran:",
    lowestRecordedPrice: "Harga terendah direkodkan:",
    priceRecordedBeforeNote: "Harga ini pernah direkodkan sebelum ini.",
    priceLabelNewLow: "Harga Terendah Direkodkan",
    priceLabelReturningLow: "Kembali ke Harga Terendah",
    priceLabelAboveLow: "Di Atas Harga Terendah Direkodkan",
    statPreviousPrice: "Harga Sebelum Ini",
    statLowestPrice: "Harga Terendah",
    statHighestPrice: "Harga Tertinggi",
    statFirstRecordedPrice: "Harga Pertama Direkodkan",
    statPriceChangeCount: "Bilangan Perubahan Harga",
    statReachedThisPriceBefore: "Pernah Capai Harga Ini",
    tableDate: "Tarikh",
    tablePrice: "Harga",
    tableChange: "Perubahan",
    noHistory: (siteName) => `${siteName} belum mempunyai cukup sejarah harga direkodkan untuk produk ini.`,
    cheapestBadge: "Termurah",
    ratingCount: (count) => `${count} ulasan`,
    viewCta: "Lihat",
    descriptionByBrand: (productName, brand) => `${productName} oleh ${brand}.`,
    descriptionNoBrand: (productName) => `${productName}.`,
    descriptionAvailableAt: (marketplaceNames) => `Tersedia di ${marketplaceNames}.`,
    descriptionNoActiveSeller: "Buat masa ini tiada penjual aktif direkodkan.",
    descriptionTracksHistory: (siteName) => `${siteName} menjejak sejarah harga produk ini dari semasa ke semasa.`,
    viewDealCta: (marketplaceName) => `Lihat Tawaran di ${marketplaceName}`,
    priceHistoryTableToggle: "Lihat jadual penuh sejarah harga",
    priceChartSummary: (lowPrice, highPrice, currentPrice) =>
      `Harga berjulat dari ${lowPrice} hingga ${highPrice}. Harga semasa: ${currentPrice}.`,
    priceChartSingleObservation: "Baru satu harga direkodkan setakat ini.",
  },

  categoryPage: {
    titleSuffix: "Tawaran",
    metaTitleSuffix: "Tawaran",
    metaDescription: (categoryName, siteName) =>
      `Cari tawaran dan penurunan harga terkini untuk ${categoryName}, dikesan daripada harga sebenar oleh ${siteName}.`,
    emptyDeals: "Belum ada tawaran aktif dalam kategori ini.",
  },

  marketplacePage: {
    titleSuffix: "Tawaran",
    description: (marketplaceLabel, siteName) => `Tawaran aktif terkini dari ${marketplaceLabel}, dikemas kini oleh ${siteName}.`,
    metaTitleSuffix: "Tawaran & Penurunan Harga",
    metaDescription: (marketplaceLabel, siteName) =>
      `Tawaran dan penurunan harga terkini dari ${marketplaceLabel}, dikesan daripada perubahan harga sebenar oleh ${siteName}.`,
    emptyDeals: (marketplaceLabel) => `Belum ada tawaran aktif dari ${marketplaceLabel} sekarang.`,
  },

  priceAlert: {
    triggerButton: "Jejak Harga",
    modalHeading: "Tetapkan makluman harga",
    modalDescription: "{siteName} menyemak harga secara berkala dan boleh e-mel anda apabila harga produk ini berubah.",
    emailLabel: "E-mel",
    emailPlaceholder: "anda@contoh.com",
    alertTypeLabel: "Jenis makluman",
    alertTypeTargetPrice: "Maklumkan saya apabila harga mencapai",
    alertTypeAnyDrop: "Maklumkan saya pada sebarang penurunan harga",
    alertTypeAllTimeLow: "Maklumkan saya pada harga terendah baharu",
    targetPriceLabel: "Harga sasaran (RM)",
    targetPricePlaceholder: "cth. 599",
    targetPriceAlreadyMet:
      "Harga semasa ({currentPrice}) sudah berada pada atau di bawah sasaran anda ({targetPrice}) — anda akan dimaklumkan sebaik makluman ini disahkan.",
    submitButton: "Tetapkan Makluman",
    submitPending: "Menyimpan…",
    cancelButton: "Batal",
    successHeading: "Hampir selesai",
    successBody: "Jika e-mel tersebut boleh menerima makluman, sila semak peti masuk anda untuk pautan pengesahan.",
    notInstantNote: "Harga disemak secara berkala, bukan serta-merta — ini bukan makluman masa nyata.",
    errorInvalidEmail: "Masukkan alamat e-mel yang sah.",
    errorInvalidTargetPrice: "Masukkan harga sasaran lebih daripada RM0.",
    errorGeneric: "Sesuatu tidak kena. Sila cuba lagi.",
    confirmPromptHeading: "Sahkan makluman harga anda",
    confirmPromptBody: "Tekan butang di bawah untuk mengaktifkan makluman harga ini.",
    confirmSubmitButton: "Sahkan Makluman Harga",
    confirmSubmitPending: "Mengesahkan…",
    confirmSuccessHeading: "Makluman disahkan",
    confirmSuccessBody: "Makluman harga anda kini aktif. {siteName} akan mengemel anda apabila ia dicetuskan.",
    confirmInvalidHeading: "Pautan tidak sah",
    confirmInvalidBody: "Pautan pengesahan ini tidak sah, telah tamat tempoh, atau telah digunakan.",
    unsubscribeSuccessHeading: "Langganan dibatalkan",
    unsubscribeSuccessBody: "Anda tidak akan lagi menerima e-mel untuk makluman harga ini.",
    unsubscribeInvalidHeading: "Pautan tidak sah",
    unsubscribeInvalidBody: "Pautan berhenti langganan ini tidak sah atau telah digunakan.",
    deliveryUnavailableHeading: "Makluman harga akan datang tidak lama lagi",
    deliveryUnavailableBody: "Penghantaran e-mel belum disambungkan, jadi kami belum boleh menghantar makluman buat masa ini. Sila semak semula kemudian.",
    backToProductCta: "Kembali ke produk",
    backHomeCta: "Kembali ke laman utama",
  },

  about: {
    pageTitle: "Tentang Cheapskit",
    metaDescription:
      "Cheapskit ialah laman penemuan tawaran tertumpu Malaysia yang menyemak sama ada diskaun itu benar-benar berbaloi sebelum dipaparkan kepada anda.",
    intro:
      "Cheapskit wujud atas satu sebab: diskaun kedai dalam talian tidak selalu seperti yang kelihatan. Kami menjejak harga dan menyemaknya berdasarkan bukti sebenar sebelum mengisytiharkan sesuatu sebagai tawaran, supaya anda tidak perlu berbuat demikian.",
    sections: [
      {
        heading: "Apa Yang Kami Lakukan",
        body: "Kami memantau harga daripada kedai dalam talian dan pasaran, dan — apabila bukti tersedia — membandingkan harga semasa dengan harga runcit biasa di Malaysia. Sesuatu penyenaraian hanya dipaparkan sebagai tawaran di Cheapskit apabila perbandingan itu benar-benar menyokongnya, bukan sekadar kerana kedai meletakkan lencana diskaun.",
      },
      {
        heading: "Bagaimana Kami Menjana Pendapatan",
        body: "Sebahagian pautan di Cheapskit ialah pautan gabungan (affiliate). Jika anda membeli melalui pautan tersebut, kami mungkin memperoleh komisen kecil daripada kedai atau pasaran itu — ini tidak meningkatkan harga yang anda bayar. Sama ada sesuatu dipaparkan sebagai tawaran ditentukan sebelum sebarang komisen diambil kira.",
      },
      {
        heading: "Bukan Penjual",
        body: "Cheapskit ialah laman penemuan dan perbandingan, bukan peruncit atau pasaran. Apabila anda mengklik pautan, anda membeli daripada kedai atau pasaran asal — seperti Shopee atau peruncit yang disenaraikan — dan penyenaraian, stok serta harga akhir mereka yang terpakai, bukan milik kami.",
      },
    ],
  },

  contact: {
    pageTitle: "Hubungi Kami",
    metaDescription: "Cara menghubungi Cheapskit dan di mana untuk mendapatkan jawapan buat masa ini.",
    intro:
      "Cheapskit belum mempunyai peti masuk sokongan khusus lagi. Berikut adalah apa yang tersedia sekarang, dan ke mana untuk merujuk semasa ciri ini sedang dibina.",
    sections: [
      {
        heading: "Sesuatu Kelihatan Tidak Kena?",
        body: "Maklumat tawaran disemak pada masa ia diterbitkan, tetapi harga dan stok berubah dengan pantas, dan kesilapan mungkin berlaku. Jika harga atau diskaun kelihatan tidak kena, anggap penyenaraian kedai itu sendiri sebagai sumber rujukan sebenar — angka harga dan penjimatan Cheapskit adalah panduan, bukan jaminan.",
      },
      {
        heading: "Buat Masa Ini",
        body: "Anda boleh melayari tawaran aktif, membaca cara Cheapskit berfungsi, atau menyemak Terma Penggunaan, Dasar Privasi dan Pendedahan Gabungan kami untuk maklumat lanjut tentang cara laman ini beroperasi.",
      },
    ],
  },

  terms: {
    pageTitle: "Terma Penggunaan",
    metaDescription: "Terma yang terpakai untuk penggunaan Cheapskit, dalam bahasa yang mudah difahami.",
    intro:
      "Terma ini merangkumi penggunaan anda terhadap Cheapskit. Ini adalah ringkasan praktikal peringkat MVP tentang cara laman ini berfungsi, bukan nasihat undang-undang formal. Dengan menggunakan Cheapskit, anda bersetuju dengan perkara di bawah.",
    sections: [
      {
        heading: "Apakah Cheapskit",
        body: "Cheapskit ialah laman penemuan tawaran dan perbandingan harga yang meliputi kedai dalam talian dan pasaran yang tersedia di Malaysia. Kami tidak menjual, menghantar atau memenuhi sebarang produk secara langsung, dan kami bukan pihak dalam sebarang pembelian yang anda buat melalui pautan di laman ini.",
      },
      {
        heading: "Pautan Gabungan",
        body: "Banyak pautan di Cheapskit ialah pautan gabungan. Mengklik pautan tersebut dan menyelesaikan pembelian mungkin memperoleh Cheapskit komisen daripada kedai atau pasaran itu. Ini tidak sama sekali meningkatkan harga yang anda dikenakan. Rujuk Pendedahan Gabungan kami untuk maklumat lanjut.",
      },
      {
        heading: "Ketepatan Maklumat",
        body: "Harga, diskaun, tahap stok dan skor tawaran yang dipaparkan di Cheapskit adalah berdasarkan maklumat yang tersedia semasa ia terakhir disemak, dan boleh berubah di kedai atau pasaran pada bila-bila masa, termasuk selepas anda mengklik pautan. Sentiasa sahkan harga akhir, ketersediaan dan terma di laman kedai atau pasaran itu sendiri sebelum membeli.",
      },
      {
        heading: "Tiada Jaminan",
        body: "Cheapskit disediakan \"seadanya,\" tanpa sebarang jaminan dalam apa jua bentuk, sama ada nyata atau tersirat, termasuk berkaitan ketepatan, kesempurnaan atau ketepatan masa bagi sebarang maklumat harga, diskaun atau produk yang dipaparkan.",
      },
      {
        heading: "Had Liabiliti",
        body: "Setakat yang dibenarkan oleh undang-undang, Cheapskit tidak bertanggungjawab atas sebarang kerugian atau kerosakan yang timbul daripada pergantungan anda terhadap maklumat yang dipaparkan di laman ini, atau daripada urusan anda dengan mana-mana kedai atau pasaran pihak ketiga yang dipautkan daripadanya.",
      },
      {
        heading: "Perubahan Kepada Terma Ini",
        body: "Kami mungkin mengemas kini terma ini apabila Cheapskit berubah. Terus menggunakan laman ini selepas kemas kini bermakna anda menerima terma yang disemak semula.",
      },
    ],
  },

  privacy: {
    pageTitle: "Dasar Privasi",
    metaDescription: "Apa yang Cheapskit kumpul, sebabnya, dan cara ia digunakan.",
    intro:
      "Ini adalah ringkasan praktikal peringkat MVP tentang apa yang Cheapskit kumpul dan sebabnya, bukan pengganti nasihat undang-undang formal. Kami mengumpul seminimum mungkin untuk menjalankan laman ini.",
    sections: [
      {
        heading: "Apa Yang Kami Kumpul",
        body: "Jika anda menyediakan makluman harga, kami mengumpul alamat e-mel yang anda berikan dan produk/harga yang anda ingin dimaklumkan, semata-mata untuk menghantar makluman tersebut. Maklumat teknikal standard, seperti halaman yang dilawati, juga mungkin dikumpul untuk memastikan laman ini berjalan dengan lancar dan memahami penggunaan keseluruhan.",
      },
      {
        heading: "Bagaimana Kami Menggunakannya",
        body: "E-mel makluman harga digunakan hanya untuk memberitahu anda apabila syarat harga pilihan anda dipenuhi, dan untuk membolehkan anda mengesahkan atau berhenti melanggan makluman tersebut. Kami tidak menjual maklumat peribadi anda.",
      },
      {
        heading: "Kuki & Analitik",
        body: "Cheapskit mungkin menggunakan analitik asas yang mengambil kira privasi untuk memahami cara laman ini digunakan, dan kuki fungsian yang diperlukan untuk laman ini berfungsi dengan betul, seperti mengingati pilihan bahasa anda.",
      },
      {
        heading: "Pautan Pihak Ketiga & Gabungan",
        body: "Mengklik pautan ke kedai atau pasaran akan membawa anda ke pihak ketiga dengan amalan privasi tersendiri, berasingan daripada Cheapskit. Kami menggalakkan anda menyemak dasar mereka sebelum memberikan sebarang maklumat di sana.",
      },
      {
        heading: "Keselamatan Data",
        body: "Kami mengambil langkah munasabah dan praktikal untuk melindungi maklumat terhad yang kami simpan, tetapi tiada perkhidmatan dalam talian dapat menjamin keselamatan sepenuhnya.",
      },
      {
        heading: "Hubungi Kami",
        body: "Cheapskit belum mempunyai peti masuk privasi khusus lagi — lihat halaman Hubungi Kami kami untuk apa yang tersedia sekarang.",
      },
    ],
  },

  affiliateDisclosure: {
    pageTitle: "Pendedahan Gabungan",
    metaDescription: "Cara Cheapskit menggunakan pautan gabungan, dan apa maksudnya untuk anda.",
    intro: "Cheapskit disokong oleh pembaca melalui pautan gabungan. Berikut adalah maksud sebenarnya.",
    sections: [
      {
        heading: "Apakah Pautan Gabungan?",
        body: "Pautan gabungan ialah pautan yang dijejak ke kedai atau pasaran. Jika anda mengklik pautan tersebut dan membuat pembelian, kedai atau pasaran itu mungkin membayar Cheapskit komisen kecil, tanpa sebarang kos tambahan kepada anda.",
      },
      {
        heading: "Ia Tidak Menyebabkan Anda Membayar Lebih",
        body: "Menggunakan pautan gabungan tidak sama sekali meningkatkan harga yang anda bayar. Harga yang dipaparkan di laman kedai atau pasaran itu sendiri ialah harga yang anda dikenakan, sama ada dengan komisen atau tidak.",
      },
      {
        heading: "Tawaran Dinilai Secara Bebas",
        body: "Sama ada sesuatu dipaparkan sebagai tawaran di Cheapskit ditentukan dengan membandingkan harganya berdasarkan bukti yang tersedia, bukan berdasarkan pautan mana yang membayar komisen. Sesuatu produk tidak dipromosikan lebih, atau dinilai dengan piawaian lebih rendah, kerana ia kebetulan pautan gabungan.",
      },
      {
        heading: "Bukan Penjual",
        body: "Cheapskit tidak menjual, menghantar atau mengendalikan pembayaran untuk sebarang produk yang dipaparkan di laman ini, melainkan dinyatakan sebaliknya secara jelas pada sesuatu halaman. Kedai atau pasaran yang anda diarahkan kepada adalah penjual, dan terma, stok serta harga mereka yang terpakai.",
      },
    ],
  },
};
