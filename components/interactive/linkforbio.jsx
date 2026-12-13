"use client";

import { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import { useAuth } from "../../auth";
import { Avatar, AvatarFallback, AvatarImage } from "../ui/avatar";
import ViewerStats from "./ViewerStats";
import SocialLinks from "./SocialLinks";
import { motion } from "framer-motion";
import useIntroDone from "@/components/motion/useIntroDone";

const Car = dynamic(() => import("../media/car"), { ssr: false, loading: () => <p>Loading...</p> });

// 首屏入场（等开场遮罩拉开才开始）：
// 车的卡片轻轻放大淡入 → 头像弹出 → 名字一个字母一个字母从下面冒出来 → 地点、访客 → 社交图标依次点亮
const EASE = [0.22, 1, 0.36, 1];
const NAME = "Jkeroro";

function rise(go, delay, from = { opacity: 0, y: 12 }) {
  return {
    initial: from,
    animate: go ? { opacity: 1, y: 0, scale: 1 } : undefined,
    transition: { duration: 0.6, delay, ease: EASE },
  };
}

export default function LinkforBio() {
  const go = useIntroDone() !== null;
  const { isOnline, lastActivity, loading, isAdmin } = useAuth();
  const [hasActiveVisitors, setHasActiveVisitors] = useState(false);
  
  // 检查是否有活跃访问者（管理员在线表示有访问者）
  useEffect(() => {
    // 如果有管理员在线，表示有活跃访问者
    setHasActiveVisitors(isOnline);
  }, [isOnline]);
  
  // 显示状态逻辑：有访问者（管理员在线）显示绿色，否则显示红色并显示上次登录时间
  const statusColor = hasActiveVisitors ? "bg-green-500" : "bg-red-500";
  const statusText = loading
    ? "Loading..."
    : hasActiveVisitors
    ? "Online"
    : lastActivity
    ? `Last Active: ${lastActivity}`
    : "Offline";

  return (
    <>
      <div className="relative flex flex-col items-center mt-8 mx-4">
        <motion.div className="w-full flex justify-center" {...rise(go, 0, { opacity: 0, scale: 0.97 })}>
          <Car />
        </motion.div>

        {/* 个人资料显示 */}
        <motion.div
          className="absolute bottom-[-45px] flex flex-col gap-y-1 items-center"
          initial={{ opacity: 0, scale: 0.6 }}
          animate={go ? { opacity: 1, scale: 1 } : undefined}
          transition={{ type: "spring", stiffness: 260, damping: 18, delay: 0.18 }}
        >
          <Avatar className="size-20 border">
            <AvatarImage src="/pfp.webp" alt="个人头像" />
            <AvatarFallback>CN</AvatarFallback>
          </Avatar>
          {/* 始终显示状态：有访问者显示绿色，否则显示红色和上次登录时间 */}
          {!loading && statusText && (
            <div className="flex items-center gap-2 mt-1 mr-2">
              <span className={`w-2 h-2 rounded-full ${statusColor}`} />
              <span className="text-white text-xs">{statusText}</span>
            </div>
          )}
        </motion.div>
      </div>

      {/* 用户名和地理位置 */}
      <div className="flex flex-col items-center mt-12">
        <h1
          aria-label={NAME}
          className="flex text-white font-bold text-2xl tracking-tight font-[family-name:var(--font-brand)]"
        >
          {NAME.split("").map((ch, i) => (
            <span key={i} aria-hidden="true" className="inline-block overflow-hidden pb-[0.08em] -mb-[0.08em]">
              <motion.span
                className="inline-block"
                initial={{ y: "110%" }}
                animate={go ? { y: "0%" } : undefined}
                transition={{ duration: 0.55, delay: 0.38 + i * 0.045, ease: EASE }}
              >
                {ch}
              </motion.span>
            </span>
          ))}
        </h1>
        <motion.h2 className="text-white font-semibold text-sm" {...rise(go, 0.7, { opacity: 0, y: 6 })}>
          CN <span className="mx-1">✈️</span> HK <span className="mx-1">✈️</span> US
        </motion.h2>
        <motion.div className="mt-3" {...rise(go, 0.8, { opacity: 0, y: 6 })}>
          <ViewerStats />
        </motion.div>
      </div>

      {/* Social Links */}
      <SocialLinks lit={go} litDelay={0.9} />
    </>
  );
}