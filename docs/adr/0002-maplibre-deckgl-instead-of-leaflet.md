# 用 MapLibre GL + deck.gl 取代 Leaflet

規格 v0.1 指定 Leaflet，但朋友可以在台灣兩端，搜尋動畫要在 5 秒內畫出全台約 24 萬個路口、61 萬條道路的變化，這只有在顯卡上做才順。Leaflet 本身用 DOM/Canvas 繪圖，接 WebGL 圖層只能靠社群套件；MapLibre GL JS 本身就是 WebGL，deck.gl 官方支援疊在 MapLibre 上。所以改用 MapLibre GL JS 顯示 OpenStreetMap 點陣圖磚，搜尋動畫用 deck.gl 圖層，每個路口的「發現步數／確定步數」放在 GPU 屬性裡，播放時只改目前步數，由顯卡決定顏色。
