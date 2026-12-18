// Real brand logos, from the brand_logos folder (2026-12-16). Aspect = width / height.
// onDark: the artwork is white, so it sits on the brand colour instead of a white tile.

import l_redbull from "../assets/logos/redbull.svg";
import l_bt from "../assets/logos/bt.svg";
import l_ursus from "../assets/logos/ursus.png";
import l_oppo from "../assets/logos/oppo.svg";
import l_cocacola from "../assets/logos/cocacola.svg";
import l_emag from "../assets/logos/emag.svg";
import l_essence from "../assets/logos/essence.png";
import l_hs from "../assets/logos/hs.svg";
import l_lidl from "../assets/logos/lidl.svg";
import l_glo from "../assets/logos/glo.png";
import l_sprite from "../assets/logos/sprite.svg";
import l_takis from "../assets/logos/takis.png";
import l_jager from "../assets/logos/jager.svg";
import l_bump from "../assets/logos/bump.png";
import l_bumbu from "../assets/logos/bumbu.svg";
import l_velo from "../assets/logos/velo.svg";
import l_kent from "../assets/logos/kent.png";
import l_stayfit from "../assets/logos/stayfit.png";
import l_promotors from "../assets/logos/promotors.svg";

export const LOGOS: Record<string, { src: string; aspect: number; onDark?: boolean }> = {
  "p-redbull": { src: l_redbull, aspect: 1.653 },
  "p-bt": { src: l_bt, aspect: 5.405 },
  "p-ursus": { src: l_ursus, aspect: 2.743 },
  "p-oppo": { src: l_oppo, aspect: 4.206 },
  "p-cocacola": { src: l_cocacola, aspect: 3.188 },
  "p-emag": { src: l_emag, aspect: 3.759 },
  "p-essence": { src: l_essence, aspect: 7.273 },
  "p-hs": { src: l_hs, aspect: 2.233 },
  "p-lidl": { src: l_lidl, aspect: 1.000 },
  "p-glo": { src: l_glo, aspect: 1.200 },
  "p-sprite": { src: l_sprite, aspect: 1.415 },
  "p-takis": { src: l_takis, aspect: 1.039 },
  "p-jager": { src: l_jager, aspect: 0.955 },
  "p-bump": { src: l_bump, aspect: 1.000 },
  "p-bumbu": { src: l_bumbu, aspect: 3.402, onDark: true },
  "p-velo": { src: l_velo, aspect: 4.624 },
  "p-kent": { src: l_kent, aspect: 4.754 },
  "p-stayfit": { src: l_stayfit, aspect: 4.037 },
  "p-promotors": { src: l_promotors, aspect: 4.739 },
};
