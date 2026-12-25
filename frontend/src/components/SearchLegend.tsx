/** What the search animation is drawing. Shown beside the playback controls. */
export default function SearchLegend() {
  return (
    <figure className="legend" aria-label="動畫圖例">
      <figcaption>每位朋友用自己的顏色，各自從自己的位置跑一次。</figcaption>
      <ul>
        <li>
          <span className="legend__line legend__line--multi" aria-hidden />
          實線：已經找到最短路的道路
        </li>
        <li>
          <span className="legend__dots legend__dots--multi" aria-hidden>
            <i />
            <i />
            <i />
          </span>
          亮點：正在往外探索的路口
        </li>
        <li>
          <span className="legend__faint" aria-hidden />
          淡線：還沒走到的道路
        </li>
      </ul>
    </figure>
  );
}
