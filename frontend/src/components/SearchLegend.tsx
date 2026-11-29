/** What the search animation is drawing. Shown beside the playback controls. */
export default function SearchLegend() {
  return (
    <figure className="legend" aria-label="動畫圖例">
      <figcaption>每位朋友用自己的顏色，各自從自己的位置跑一次。</figcaption>
      <ul>
        <li>
          <span className="legend__line" aria-hidden />
          實線：已確定（settled），距離已經定案
        </li>
        <li>
          <span className="legend__dot" aria-hidden />
          亮點：待確認（frontier），還在優先佇列裡
        </li>
        <li>
          <span className="legend__faint" aria-hidden />
          淡線：尚未探索的道路
        </li>
      </ul>
    </figure>
  );
}
