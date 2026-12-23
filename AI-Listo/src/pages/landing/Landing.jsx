import { useEffect, useState } from "react";
import LandingDesktop from "./LandingDesktop";
import LandingMobile from "./LandingMobile";

// Use precisely the same media query as the build-time homepage snapshots.
const MOBILE_QUERY = "(max-width: 1024px)";
export default function Landing() {
  const [isMobile, setIsMobile] = useState(() => window.matchMedia(MOBILE_QUERY).matches);
  useEffect(() => {
    const media = window.matchMedia(MOBILE_QUERY);
    const sync = () => setIsMobile(media.matches);
    media.addEventListener("change", sync);
    sync();
    return () => media.removeEventListener("change", sync);
  }, []);
  return isMobile ? <LandingMobile /> : <LandingDesktop />;
}
