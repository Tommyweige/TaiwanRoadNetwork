import { useState } from "react";
import type { RoomPanelModel } from "../rooms/useRoom";

/** Create or join a shared map room. Hidden actions stay out of the way until someone asks. */
export default function RoomPanel({ room }: { room: RoomPanelModel }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const busy = room.phase === "connecting";

  if (room.selfId !== null && room.code !== null) {
    return (
      <section className="room-panel" aria-label="房間">
        <h2>
          房間 <span className="room-code">{room.code}</span>
        </h2>
        <p className="hint">你只能移動自己的朋友。其他人的位置會即時更新。找集合點仍在這台電腦計算。</p>
        <div className="room-actions">
          <button
            type="button"
            onClick={() => {
              void room.onCopy(room.code ?? "").then((ok) => {
                setCopied(ok);
                setCopyFailed(!ok);
              });
            }}
          >
            {copied ? "已複製" : "複製代碼"}
          </button>
          <button type="button" onClick={room.onLeave}>
            離開房間
          </button>
        </div>
        {copyFailed && <p className="warn">請自己選取上面的代碼。</p>}
        {room.error && (
          <p className="warn" role="alert">
            {room.error}
          </p>
        )}
      </section>
    );
  }

  return (
    <section className="room-panel" aria-label="房間">
      <h2>一起看地圖</h2>
      <p className="hint">開一個 4 位數房間，或加入朋友的房間。不填密碼表示知道代碼就能加入。沒有房間時，還是自己放朋友。</p>
      <label>
        你的名字
        <input value={name} maxLength={20} onChange={(event) => setName(event.target.value)} />
      </label>
      <label>
        密碼（可不填）
        <input
          type="password"
          value={password}
          maxLength={64}
          autoComplete="off"
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      <button type="button" className="primary" disabled={busy} onClick={() => room.onCreate(name, password)}>
        {busy ? "連線中…" : "開房間"}
      </button>
      <div className="room-join">
        <label>
          房間代碼
          <input
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={code}
            placeholder="4 位數"
            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 4))}
          />
        </label>
        <button type="button" disabled={busy || code.length !== 4} onClick={() => room.onJoin(code, password, name)}>
          加入房間
        </button>
      </div>
      {room.error && (
        <p className="warn" role="alert">
          {room.error}
        </p>
      )}
    </section>
  );
}
