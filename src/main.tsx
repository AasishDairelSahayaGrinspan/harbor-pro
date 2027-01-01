import React from "react";
import ReactDOM from "react-dom/client";
import { MotionConfig } from "motion/react";
import { GlassProvider } from "refract-ui";
import { DirectionProvider } from "@/components/foundations/direction/direction";
import App from "./App";
import "@/styles/globals.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      <DirectionProvider locale="en-US">
        <GlassProvider material="regular" theme="auto" className="pier-glass-shell h-screen w-screen overflow-hidden">
          <App />
        </GlassProvider>
      </DirectionProvider>
    </MotionConfig>
  </React.StrictMode>,
);
