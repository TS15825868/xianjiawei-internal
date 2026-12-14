/* ERP 產品中心唯讀參考。成分來源：官網 b3ff2bac476252c08ca924e733a21342d2b940dd 的
 * public-product-master.json、partner-catalog.json (public === true)。
 * 官網權威更新後，按 id 比對全部公開項目與子款；逐筆依原順序更新成分，再執行本專用測試。
 * 不從網頁功效文案補資料，ERP 說明快照不是配方、庫存、售價或法規認定主檔。
 */
(() => {
  const products = [
    ["guilu-gao","龜鹿膏",["鹿角萃取物","龜板萃取物","枸杞","紅棗","黃耆","粉光蔘"],[]],
    ["guilu-drink-30","龜鹿飲30cc玻璃罐",["水","鹿角萃取物","龜板萃取物","枸杞","紅棗","黃耆","粉光蔘"],[]],
    ["guilu-drink-180","龜鹿飲180cc鋁袋",["水","鹿角萃取物","龜板萃取物","枸杞","紅棗","黃耆","粉光蔘"],[]],
    ["luerong-fen","鹿茸粉",["鹿茸"],[]],
    ["jinan-sisheng-siwuyin","參仲四物飲",["純水","紅棗","枸杞子","熟地","白芍","當歸","川芎","人參","杜仲葉","香菇萃取液","焦磷酸鐵"],[]],
    ["danshen-tea-collection","丹參茶包系列",[],[["jianfeng-rose-fruit-tea","臺灣丹參玫瑰果茶",["臺灣丹參","玫瑰","檸檬","綠茶","水果乾"]],["jianfeng-leisure-tea","臺灣丹參懈悠活養生茶",["臺灣丹參","茶葉"]],["jianfeng-wudahan-tea","武大漢丹參茶",["臺灣丹參","瑪卡","紅景天","刺五加"]],["jianfeng-fiber-tea","臺灣丹參纖體茶",["臺灣丹參","荷葉","綠茶"]],["jianfeng-white-tea","臺灣白茶丹參飲",["臺灣白茶","臺灣丹參"]],["jianfeng-refresh-tea","臺灣丹參舒活茶",["臺灣丹參","西洋參","三七葉","薄荷"]]]],
    ["guilu-vitality","龜鹿活力飲（葡萄糖胺）",["純水","大棗","黨參","龜甲","鹿角萃取液","葡萄糖胺"],[]],
    ["uboss-sizhenbao","四珍寶",["鹿角萃取物","全龜萃取物","黨蔘萃取物","枸杞","紅棗","葡萄糖胺","鯊魚軟骨素"],[]],
    ["royalherb-erzhenbao-64","二珍寶",["全龜萃取物","馴鹿角萃取物","水","葡萄糖胺","鯊魚軟骨素"],[]],
    ["baumann-ginseng-loquat","寶曼花旗參枇杷軟糖",["砂糖","麥芽糖","椰子油","明膠（動物來源）","植物萃取物（枇杷葉、桔梗、茯苓、陳皮、蓮子、羅漢果、生薑）","花旗參","蜂蜜","香料","焦糖色素","薄荷","棕櫚蠟"],[]],
    ["sun-e-ginseng-citrus","上裕花旗參冰橙檸檬軟糖",["砂糖","麥芽糖","椰子油","明膠（動物來源）","檸檬酸","花旗參","檸檬濃縮果汁","柳橙濃縮果汁","香料","焦糖色素","薄荷","棕櫚蠟"],[]]
  ];
  const roles = {
    "水": "配方的液體基底。",
    "純水": "配方的液體基底。",
    "鹿角萃取物": "鹿角來源的動物性萃取原料。",
    "鹿角萃取液": "鹿角來源的動物性萃取原料。",
    "馴鹿角萃取物": "鹿角來源的動物性萃取原料。",
    "龜板萃取物": "龜來源的動物性原料；部位及製備方式依標示，不互換名稱。",
    "全龜萃取物": "龜來源的動物性原料；部位及製備方式依標示，不互換名稱。",
    "龜甲": "龜來源的動物性原料；部位及製備方式依標示，不互換名稱。",
    "枸杞": "帶來果香與自然甜味的配方原料。",
    "枸杞子": "帶來果香與自然甜味的配方原料。",
    "紅棗": "帶來果香與自然甜味的配方原料。",
    "大棗": "帶來果香與自然甜味的配方原料。",
    "黃耆": "草本配方原料；個別比例和風味貢獻未確認。",
    "粉光蔘": "草本配方原料；個別比例和風味貢獻未確認。",
    "熟地": "草本配方原料；個別比例和風味貢獻未確認。",
    "白芍": "草本配方原料；個別比例和風味貢獻未確認。",
    "當歸": "草本配方原料；個別比例和風味貢獻未確認。",
    "川芎": "草本配方原料；個別比例和風味貢獻未確認。",
    "人參": "草本配方原料；個別比例和風味貢獻未確認。",
    "杜仲葉": "草本配方原料；個別比例和風味貢獻未確認。",
    "黨參": "草本配方原料；個別比例和風味貢獻未確認。",
    "黨蔘萃取物": "草本配方原料；個別比例和風味貢獻未確認。",
    "臺灣丹參": "草本配方原料；個別比例和風味貢獻未確認。",
    "瑪卡": "草本配方原料；個別比例和風味貢獻未確認。",
    "紅景天": "草本配方原料；個別比例和風味貢獻未確認。",
    "刺五加": "草本配方原料；個別比例和風味貢獻未確認。",
    "荷葉": "草本配方原料；個別比例和風味貢獻未確認。",
    "西洋參": "草本配方原料；個別比例和風味貢獻未確認。",
    "三七葉": "草本配方原料；個別比例和風味貢獻未確認。",
    "花旗參": "草本配方原料；個別比例和風味貢獻未確認。",
    "鹿茸": "這款粉末的原料，與鹿角萃取物不同。",
    "香菇萃取液": "菇類風味來源。",
    "焦磷酸鐵": "含鐵的配方原料，不以成分名稱推定鐵含量或效果。",
    "玫瑰": "花香來源。",
    "檸檬": "柑橘風味原料。",
    "檸檬濃縮果汁": "柑橘風味原料。",
    "柳橙濃縮果汁": "柑橘風味原料。",
    "綠茶": "茶湯的風味基底。",
    "茶葉": "茶湯的風味基底。",
    "臺灣白茶": "茶湯的風味基底。",
    "水果乾": "果味來源；種類依實物標示。",
    "薄荷": "薄荷風味來源。",
    "葡萄糖胺": "配方標示原料，不是鈣或膠原蛋白。鹽型和每份含量待確認。",
    "鯊魚軟骨素": "配方標示原料；規格和每份含量待確認，不能自行判定是軟骨粉或硫酸軟骨素。",
    "砂糖": "甜味來源，也構成糖果基底。",
    "麥芽糖": "甜味來源，也構成糖果基底。",
    "椰子油": "配方油脂，影響口感。",
    "明膠（動物來源）": "形成軟糖的膠質與彈性。",
    "植物萃取物（枇杷葉、桔梗、茯苓、陳皮、蓮子、羅漢果、生薑）": "混合草本風味原料，個別用量與用途未確認。",
    "蜂蜜": "蜂蜜風味及甜味來源。",
    "香料": "調整香氣與風味。",
    "焦糖色素": "調整成品色澤。",
    "棕櫚蠟": "一般用於糖果表面上光或防黏，實際用途以原廠資料為準。",
    "檸檬酸": "用來調整酸味。"
  };
  const selected = new Set(["jinan-sisheng-siwuyin","danshen-tea-collection","guilu-vitality","uboss-sizhenbao","royalherb-erzhenbao-64","baumann-ginseng-loquat","sun-e-ginseng-citrus"]);
  const treasures = new Set(['royalherb-erzhenbao-64','uboss-sizhenbao']);
  const list = (parts,esc) => `<dl class="xjw-kv">${parts.map(name=>`<dt>${esc(name)}</dt><dd>${esc(roles[name]||'用途待核對，不自行推測。')}</dd>`).join('')}</dl>`;
  window.XJWIngredientGuide = Object.freeze({
    render(query,esc){
      const term=String(query||'').toLocaleLowerCase('zh-TW').trim();
      const matches=(value)=>JSON.stringify(value).toLocaleLowerCase('zh-TW').includes(term);
      const visible=products.filter(row=>!term||matches(row));
      return visible.length ? visible.map(([id,name,parts,variants])=>`<details data-ingredient-product="${esc(id)}"${term?' open':''} style="margin:8px 0"><summary><strong>${esc(name)}</strong>${selected.has(id)?'｜仙加味精選':''}</summary>${treasures.has(id)?'<p>向生技公司採購的成品，非仙加味自製，與純龜鹿膠分開。沿用既存標示紀錄，現貨以實物背標及規格書為準。</p>':''}${parts.length?list(parts,esc):''}${variants.filter(variant=>!term||matches([id,name])||matches(variant)).map(([variantId,variantName,ingredients])=>`<section data-ingredient-variant="${esc(variantId)}"><h4>${esc(variantName)}</h4>${list(ingredients,esc)}</section>`).join('')}</details>`).join('') : '<p>找不到符合的商品或成分。</p>';
    },
    panel(){
      return '<details class="card" style="padding:16px;margin:0 0 16px" data-ingredient-guide><summary><strong>成分用途查詢｜客服與文案參考</strong></summary><p>整理成分在食品中的一般角色，不代表製造商的配方設計或人體效果。成分以當批完整原廠標籤為準；不外推含量、保健效果或食品／藥品認定。</p><p>仙加味目前不自製龜鹿膠塊類；二珍寶、四珍寶為生技公司成品。不影響歷史資料、現貨或購買設定。</p><p>要給客人看的白話介紹：<a href="https://ts15825868.github.io/xianjiawei/ingredients.html#ingredient-role-guide" target="_blank" rel="noopener noreferrer">成分小辭典</a>・<a href="https://ts15825868.github.io/xianjiawei/hanfang-baike.html#complete-ingredient-index" target="_blank" rel="noopener noreferrer">搜尋原料</a>。</p><div class="xjw-toolbar"><label for="ingredientGuideFilter">查商品或成分</label><input id="ingredientGuideFilter" type="search" placeholder="例如：葡萄糖胺、二珍寶、明膠"></div><div id="ingredientGuideList"></div></details>';
    }
  });
})();
