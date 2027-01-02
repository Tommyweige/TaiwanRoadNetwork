# 公平的店用預先吸附的路口預估車程排序

一群人要的是「哪家店對大家最公平」，不是先選一個路口再看附近有什麼。店家資料優先查詢 Google Text Search (New) Pro，額度滿或不可用時改用 OpenStreetMap 快取備援。

每位朋友仍各跑一次單源 Dijkstra，時間權重（**預估車程**，秒）留在路口上。預處理時把每家店吸附到最近的可開車路口（只讀路口座標，用固定格子找最近點，不建道路幾何的空間索引，以免在 24 GB 的機器上把全台路網再複製一份）。計算時兩種來源（Google 即時店家與 OSM 備援店家）都經過同一套 `app/places/rank.py` 排序：檢查所有朋友可達、過濾無效店名與不適合碰面的標籤、`SAME_SHOP_M`（100 公尺）去重、多類別保底配額，並依 `duration_s` 排序（最多回傳 `TOP_SHOPS` = 30 家）。吸附距離超過 800 公尺，或有人到不了那個路口的店，不列入。

`meeting_point.py`、`rank.py` 與 `service.py` 一律將**預估車程**（`*_duration_s`，秒）與實際**道路距離**（`*_distance_m`，公尺）分開保存與傳遞，不把秒數塞進 `*_distance_m`。前端選取其他店家時，必須原子更新 `leg.duration_s`、`total_duration_s` 與 `max_duration_s`。

種類只維護 `app/places/categories.py` 一張表。燒肉先對 `cuisine` 的 `yakiniku`、`barbecue`、`korean_barbecue`；咖啡廳包含 `amenity=cafe` 和 `shop=coffee`；餐廳包含 `restaurant` 和 `fast_food`。火鍋、燒肉同時也是餐廳。

網頁一律帶種類。程式介面沒帶種類時仍回傳路口集合點，演算法測試不用改成店。分享是一段文字加上 Google 地圖座標連結，用複製或系統分享貼到 LINE，不另做會重開本站的網址。
