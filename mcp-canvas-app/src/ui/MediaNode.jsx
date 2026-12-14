import { memo, useEffect, useState } from "react";
import { Handle, Position } from "@xyflow/react";
import { SIDES } from "./canvas-model.js";
import { useCanvasApi } from "./api.js";

const POS = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left };

/** 无白壳实操截图 / 文件节点：直接吃图片，只留 1px 细边与一行等宽文件名注脚。 */
export const MediaNode = memo(function MediaNode({ data }) {
  const api = useCanvasApi();
  const [src, setSrc] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    let alive = true;
    setSrc("");
    setNote("");
    if (!data.file) {
      setNote("节点还没有文件");
      return () => { alive = false; };
    }
    api
      .readAsset(data.file)
      .then((res) => {
        if (!alive) return;
        if (res && res.dataUri) setSrc(res.dataUri);
        else setNote("独立预览：读不到工作区文件");
      })
      .catch((err) => {
        if (!alive) return;
        setNote(`读取失败：${err && err.message ? err.message : err}`);
      });
    return () => { alive = false; };
  }, [data.file, api]);

  const isVideo = /\.(mp4|webm|mov)$/i.test(String(data.file || ""));
  const caption = String(data.file || "").split("/").pop() || "未命名素材";

  return (
    <div className="media-node" data-empty={src ? "false" : "true"}>
      {SIDES.map((side) => (
        <Handle key={`s-${side}`} id={`s-${side}`} type="source" position={POS[side]} isConnectable />
      ))}
      {SIDES.map((side) => (
        <Handle key={`t-${side}`} id={`t-${side}`} type="target" position={POS[side]} isConnectable />
      ))}
      <div className="media-frame">
        {src && isVideo ? <video src={src} controls preload="metadata" /> : null}
        {src && !isVideo ? <img src={src} alt={caption} draggable={false} /> : null}
        {!src ? <div className="media-empty">{note || "正在取图……"}</div> : null}
      </div>
      <div className="media-caption" title={data.file || ""}>{caption}</div>
    </div>
  );
});
