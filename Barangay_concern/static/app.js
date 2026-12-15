(function () {
  "use strict";
  var CATS = [
    { id: "basura", label: "Basura at kalinisan" },
    { id: "kalsada", label: "Kalsada" },
    { id: "ilaw", label: "Ilaw sa kalye" },
    { id: "kapayapaan", label: "Kapayapaan at kaayusan" },
    { id: "kalusugan", label: "Kalusugan" },
    { id: "tubig", label: "Tubig at kuryente" },
    { id: "hayop", label: "Hayop" },
    { id: "iba", label: "Iba pa" }
  ];
  var CAT = {}; CATS.forEach(function (c) { CAT[c.id] = c; });
  var STATUS = { natanggap: "Natanggap", sinisiyasat: "Sinisiyasat", naaksyunan: "Naaksyunan", tapos: "Tapos na" };
  var URG = { mababa: "Mababa", katamtaman: "Katamtaman", mataas: "Mataas" };
  var PHONE_ERROR = "Maglagay ng valid na cellphone number: 09XXXXXXXXX o +639XXXXXXXXX.";
  var PHONE_PATTERN = /^(?:09\d{9}|\+639\d{9})$/;

  function $(id) { return document.getElementById(id); }
  function normalizePhone(value) { return String(value || "").trim().replace(/[\s().-]/g, ""); }
  function validPhone(value) { return PHONE_PATTERN.test(normalizePhone(value)); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }
  async function api(method, url, body, signal) {
    var res = await fetch(url, {
      method: method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: "same-origin",
      signal: signal
    });
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      var err = new Error((data && data.error) || "request_failed");
      err.feedback = data && data.message;
      err.failure = data && data.failure;
      err.retry = Number(data?.retryAfter || res.headers.get("Retry-After"));
      err.status = res.status; err.code = data && data.error; err.fallback = data && data.fallback;
      throw err;
    }
    return data;
  }

  // fill selects
  var categoryChoice = document.createElement("option");
  categoryChoice.value = "";
  categoryChoice.textContent = "Piliin ang uri";
  $("cat").appendChild(categoryChoice);
  CATS.forEach(function (c) { var o = document.createElement("option"); o.value = c.id; o.textContent = c.label; $("cat").appendChild(o); });
  var fc = $("fCat"); var all = document.createElement("option"); all.value = ""; all.textContent = "Lahat ng uri"; fc.appendChild(all);
  CATS.forEach(function (c) { var o = document.createElement("option"); o.value = c.id; o.textContent = c.label; fc.appendChild(o); });
  $("cat").value = "";

  /* ---------- state ---------- */
  var remote = [], isAdmin = false;
  var currentAssessmentSource = "manual", currentEmergency = false, currentEmergencySource = "manual";

  var assessmentToken = "", evidenceToken = "", residentUrgency = null;
  var patterns = window.safetyPatterns;
  var rules = {};
  if (patterns) Object.keys(patterns).forEach(function (key) {
    if (key === "events" || key === "clear") {
      rules[key] = Object.keys(patterns[key]).map(function (name) {
        return { name: name, pattern: new RegExp(patterns[key][name], key === "events" ? "g" : "") };
      });
    } else rules[key] = new RegExp(patterns[key]);
  });

  function hasImmediateEmergency(value) {
    if (!patterns) return false;
    var active = new Set();
    String(value || "").toLowerCase().replace(/\u2019/g, "'").replace(/[ \t]+/g, " ")
      .replace(/\b(?:hndi|hnd|ndi)\b/g, "hindi").split(rules.split).forEach(function (clause) {
        if (rules.hypothetical.test(clause) || rules.uncertain.test(clause)) return;
        rules.clear.forEach(function (rule) {
          if (rule.pattern.test(clause)) active.delete(rule.name);
        });
        if (rules.resolved.test(clause)) return;
        if (rules.past.test(clause) && !rules.ongoing.test(clause)) return;
        rules.events.forEach(function (rule) {
          var pattern = rule.pattern, id = rule.name;
          var match;
          while ((match = pattern.exec(clause))) {
            if (!rules.negative.test(clause.slice(0, match.index))) active.add(id);
          }
        });
        var flood = rules.flood.exec(clause);
        if (flood && !rules.negative.test(clause.slice(0, flood.index)) && rules.danger.test(clause)) active.add("flood");
      });
    return active.size > 0;
  }

  const cooldowns=new Map();
  function countdown(button,status,seconds,source){
    const label=source==="provider_rate_limited"?"Pansamantalang limitasyon ng AI provider.":
      button==="aiBtn"?"Pansamantalang limitasyon sa paggamit ng AI.":
      button==="askBtn"?"Pansamantalang limitasyon sa pagtatanong.":"Pansamantalang limitasyon sa pagpapadala.";
    if(!(seconds>0 && Number.isFinite(seconds))){
      $(status).textContent=label+" Subukan muli mamaya.";
      return;
    }
    const end=Date.now()+seconds*1000;
    const update=()=>{
      const left=Math.ceil((end-Date.now())/1000);
      if(left<=0){
        cooldowns.delete(button);
        $(status).textContent="";
        $(button).disabled=button==="submitBtn" && (currentEmergency||submitting);
        return;
      }
      const clock=[Math.floor(left/60),left%60].map(n=>String(n).padStart(2,"0")).join(":");
      $(button).disabled=true;
      $(status).textContent=label+" Maaari mong subukang muli pagkatapos ng "+clock+".";
      cooldowns.set(button,setTimeout(update,Math.min(500,end-Date.now())));
    };
    clearTimeout(cooldowns.get(button));
    update();
  }
  function setEmergency(flag, source) {
    currentEmergency = !!flag;
    currentEmergencySource = source || "manual";
    $("emergencyNotice").hidden = !currentEmergency;
    $("submitBtn").disabled=currentEmergency||!!submitting||cooldowns.has("submitBtn");
  }

  function preflightEmergency() {
    var text = [$("story").value, $("title").value, $("detail").value].join("\n");
    var active = hasImmediateEmergency(text);
    setEmergency(active, active ? "rule_based" : "manual");
  }

  // Resident navigation and feedback
  function menu(open) {
    $("menuBtn").setAttribute("aria-expanded",String(open));
    $("nav").classList.toggle("open",open);
  }
  $("menuBtn").onclick=()=>menu(!$("nav").classList.contains("open"));
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape" && $("nav").classList.contains("open")){
      menu(false);
      $("menuBtn").focus();
    }
  });
  document.addEventListener("click",e=>{
    if(!e.target.closest("#menuBtn"))menu(false);
  });
  document.addEventListener("focusin",e=>{
    if(!e.target.closest("#nav,#menuBtn"))menu(false);
  });
  document.querySelectorAll("[data-track]").forEach(b=>b.onclick=()=>openTracking(false));
  const navLinks=Array.from($("nav").querySelectorAll("a"));
  const launcher=$("chatLaunch");
  const avoid=document.querySelectorAll(".advisory,.how li,.intro,#reportPanel,#board,footer .wrap");
  let pendingLayout=false;
  function layout(){
    if(pendingLayout)return;
    pendingLayout=true;
    requestAnimationFrame(()=>{
      pendingLayout=false;
      const active=["board","reportPanel"].find(id=>$(id).getBoundingClientRect().top<=130)||
        (scrollY>0 && scrollY+innerHeight>=document.documentElement.scrollHeight-1?"board":"home");
      for(const link of navLinks){
        if(link.hash==="#"+active)link.setAttribute("aria-current","location");
        else link.removeAttribute("aria-current");
      }
      // Keep the launcher above the advisory while the illustration is in view.
      const advisoryTop=document.querySelector(".advisory").getBoundingClientRect().top;
      const raise=innerWidth<=1000 && advisoryTop>innerHeight*.65 && advisoryTop<innerHeight;
      launcher.style.bottom=raise?(innerHeight-advisoryTop+10)+"px":"";
      const rect=launcher.getBoundingClientRect();
      launcher.classList.toggle("covered",Array.from(avoid).some(el=>{
        const area=el.getBoundingClientRect();
        return area.right>rect.left-6 && area.bottom>rect.top-6 && area.top<rect.bottom+6;
      }));
    });
  }
  window.addEventListener("scroll",layout,{passive:true});
  window.addEventListener("resize",layout);
  new ResizeObserver(layout).observe(document.body);
  layout();

  let noticeTimer;
  function toast(text){
    clearTimeout(noticeTimer);
    $("toast").hidden=false;
    $("toast").textContent=text;
    noticeTimer=setTimeout(()=>{$("toast").hidden=true;},3500);
  }
  $("confirmDialog").addEventListener("keydown",e=>{
    if(e.key!=="Tab")return;
    e.preventDefault();
    (document.activeElement===$("keep")?$("accept"):$("keep")).focus();
  });
  function confirmChange(title,text,action,trigger=document.activeElement){
    const dialog=$("confirmDialog");
    if(dialog.open)return Promise.resolve(false);
    $("confirmTitle").textContent=title;
    $("confirmText").textContent=text;
    $("accept").textContent=action;
    dialog.returnValue="";
    return new Promise(resolve=>{
      dialog.addEventListener("close",()=>{
        $("confirmText").textContent="";
        if(trigger?.isConnected)trigger.focus({preventScroll:true});
        resolve(dialog.returnValue==="yes");
      },{once:true});
      dialog.showModal();
    });
  }

  let stage=1,reviewBody="",recommendation="";
  function storyCount(){
    $("storyCount").textContent=$("story").value.length+" / "+$("story").maxLength;
  }
  function assessmentHint(){
    $("assessmentHint").textContent=(recommendation||"Mano-manong pag-uulat. Piliin ang uri at antas ng concern.")+
      " Ang opisyal ng barangay ang gagawa ng pinal na pagtatasa.";
  }
  function goStep(next,focus=true){
    if(submitting)return;
    stage=next;
    if(!cooldowns.has("submitBtn"))$("formErr").textContent="";
    $("form").append($("formErr"));
    $("form").querySelectorAll('[aria-invalid]').forEach(input=>input.removeAttribute("aria-invalid"));
    if(next!==3){
      reviewBody="";
      $("summary").replaceChildren();
      $("privateSummary").replaceChildren();
    }
    Array.from($("steps").children).forEach((item,i)=>{
      $("step"+(i+1)).hidden=next!==i+1;
      if(next===i+1)item.setAttribute("aria-current","step");
      else item.removeAttribute("aria-current");
      item.classList.toggle("passed",i+1<next);
    });
    assessmentHint();
    if(focus){
      $("reportPanel").scrollIntoView({block:"start"});
      $([null,"storyHeading","detailHeading","reviewHeading"][stage]).focus({preventScroll:true});
    }
  }
  $("manual").onclick=()=>{
    if(ctl)ctl.abort();
    const text=$("story").value.trim();
    if(!$("detail").value && text.length<=$("detail").maxLength)$("detail").value=text;
    goStep(2);
  };
  $("nextAI").onclick=()=>goStep(2);
  $("toStory").onclick=()=>goStep(1);
  $("editDetails").onclick=()=>goStep(2);
  $("toReview").onclick=()=>$("form").requestSubmit();
  function review(rec){
    function describe(id,entries){
      const list=$(id);
      list.replaceChildren();
      for(const [key,value] of entries){
        if(!value)continue;
        const term=document.createElement("dt"),desc=document.createElement("dd");
        term.textContent=key;
        desc.textContent=value;
        list.append(term,desc);
      }
    }
    describe("summary",[
      ["Pamagat",rec.title],["Lugar",rec.location],["Uri ng concern",CAT[rec.category].label],
      ["Antas sa form",URG[rec.urgency]],["Mungkahi ng sistema",recommendation],
      ["Detalye",rec.detail]
    ]);
    describe("privateSummary",[
      ["Pangalan",rec.name||"Hindi isinama"],["Cellphone",rec.phone],["Palatandaan",rec.place],
      ["Orihinal na salaysay",rec.originalStory!==rec.detail?rec.originalStory:""]
    ]);
    goStep(3);
  }
  function invalid(id,message){
    if(stage!==2)goStep(2);
    const input=$(id);
    input.setAttribute("aria-invalid","true");
    input.setAttribute("aria-errormessage","formErr");
    const group=input.closest("fieldset")||input.closest("label");
    group.after($("formErr"));
    $("formErr").textContent=message;
    input.focus();
    input.scrollIntoView({block:"center"});
  }
  $("form").addEventListener("input",e=>{
    if(e.target.id!=="phone")e.target.removeAttribute("aria-invalid");
    if(e.target.name==="urg")$("u1").removeAttribute("aria-invalid");
    if(!cooldowns.has("submitBtn") && e.target.id!=="phone" && !$("form").querySelector('[aria-invalid]'))$("formErr").textContent="";
  });

  let page=1;
  const perPage=6;
  function icon(name){
    return '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><use href="#i-'+name+'"/></svg>';
  }
  function render() {
    var list = remote;
    var count = function (s) { return list.filter(function (x) { return x.status === s; }).length; };
    $("tally").innerHTML =
      "<span><b>" + list.length + "</b>kabuuang concern</span>" +
      "<span><b>" + (count("natanggap") + count("sinisiyasat")) + "</b>hinihintay</span>" +
      "<span><b>" + count("naaksyunan") + "</b>naaksyunan</span>" +
      "<span><b>" + count("tapos") + "</b>tapos na</span>";

    var fs = $("fStatus").value, fcv = $("fCat").value, q = $("fSearch").value.trim().toLowerCase();
    var shown = list.filter(function (x) {
      return (!fs || x.status === fs) && (!fcv || x.category === fcv) &&
        (!q || (x.title + " " + (x.summary || "") + " " + (x.publicUpdates || "") + " " + x.ticket + " " + x.category + " " + x.location).toLowerCase().indexOf(q) > -1);
    }).sort(function (a, b) { return b.createdAt - a.createdAt; });

    const pages=Math.max(1,Math.ceil(shown.length/perPage));
    page=Math.min(pages,page);
    $("pages").hidden=pages<=1;
    $("pageNo").textContent=page+" / "+pages;
    $("nextPage").disabled=page===pages;
    $("prevPage").disabled=page===1;
    $("boardNote").textContent = list.length
      ? shown.length + " ang nahanap" + (pages>1?" - Pahina "+page+" sa "+pages:"")
      : "Nananatiling pribado ang mga ulat habang sinusuri.";
    var box = $("cards");
    if (!shown.length) {
      var emptyMessage = list.length
        ? "Walang concern na tumutugma sa filter."
        : "Wala pang concern na aprubado para ipakita.";
      box.innerHTML = '<div class="empty">'+icon("list") + emptyMessage + "</div>";
      return;
    }
    box.innerHTML = shown.slice((page-1)*perPage,page*perPage).map(function (x) {
      var cat = CAT[x.category] || CAT.iba;
      var ctrl = '<button class="progress-btn" data-ticket="'+esc(x.ticket)+'">Tingnan ang Progreso</button>';
      return '<article class="card u-' + esc(x.urgency) + '">' +
        '<div class="top"><span class="pill s-' + esc(x.status) + '">' + esc(STATUS[x.status] || x.status) + "</span>"+icon(cat.id)+"</div>" +
        "<h3>" + esc(x.title) + "</h3>" +
        "<p>" + esc(x.summary) + "</p>" +
        '<div class="meta"><span class="tk">' + esc(x.ticket) + "</span><span>" + esc(cat.label) + "</span><span>" + esc(x.location || "Hindi tinukoy") + "</span></div>" +
        '<div class="meta"><span>Apurahan: ' + esc(URG[x.urgency] || "Hindi pa natatasa") + "</span>" + "<span>" + esc(dates.format(x.createdAt)) + "</span></div>" +
        (x.publicUpdates ? '<p class="public-update"><strong>Update ng opisyal:</strong> ' + esc(x.publicUpdates) + "</p>" : "") + ctrl +
        "</article>";
    }).join("");
  }
  function filterBoard(){page=1;if(lastBoard)render();}
  ["fStatus", "fCat"].forEach(id=>$(id).addEventListener("change",filterBoard));
  $("fSearch").addEventListener("input",filterBoard);
  function turnPage(direction){
    page+=direction;
    render();
    $("board").focus({preventScroll:true});
    $("board").scrollIntoView();
  }
  $("prevPage").onclick=()=>turnPage(-1);
  $("nextPage").onclick=()=>turnPage(1);
  $("refreshBoard").onclick=()=>{lastBoard="";loadConcerns();};
  const progress=$("progressDialog");
  $("cards").addEventListener("click", async function(e) {
    const ticket=e.target.dataset.ticket;
    if (!ticket) return;
    progress.dataset.ticket=ticket;
    const body=$("progressBody");
    body.textContent="Kinukuha ang progreso...";
    progress.showModal();
    try {
      const data=await api("GET","/api/concerns/"+encodeURIComponent(ticket)+"/progress");
      if (!progress.open || progress.dataset.ticket!==ticket) return;
      body.replaceChildren();
      function add(tag,text) {
        const el=document.createElement(tag);
        el.textContent=text;
        body.append(el);
      }
      add("h3",data.ticket+" - "+data.title);
      add("p","Kasalukuyang status: "+STATUS[data.status]);
      const dates=new Intl.DateTimeFormat("fil-PH",{timeZone:"Asia/Manila",dateStyle:"medium",timeStyle:"short"});
      for (const m of data.milestones) {
        add("strong",STATUS[m.status]+" - Inilathala noong "+dates.format(m.publishedAt));
        if (m.update) add("p",m.update);
      }
      if (!data.milestones.length) add("p","Wala pang inaprubahang tala ng progreso.");
    } catch (error) {
      if (progress.dataset.ticket===ticket) body.textContent="Hindi makuha ang pampublikong progreso.";
      loadConcerns();
    }
  });

  /* ---------- AI intake ---------- */
  var ctl = null, activeStory = null, lastTriagedStory = null, lastApplied = null;
  function setAiBusy(b) { $("aiBtn").setAttribute("aria-busy",String(b)); $("aiBtn").disabled = b || cooldowns.has("aiBtn"); $("aiStop").hidden = !b; }
  function clearAppliedResult() {
    if (!lastApplied) return;
    if ($("cat").value === lastApplied.category) $("cat").value = lastApplied.previousCategory;
    var urgency = lastApplied.urgency
      ? document.querySelector('input[name="urg"][value="' + lastApplied.urgency + '"]')
      : null;
    if (urgency && urgency.checked && !lastApplied.previousUrgency) urgency.checked = false;
    if (urgency && urgency.checked && lastApplied.previousUrgency) {
      document.querySelector('input[name="urg"][value="' + lastApplied.previousUrgency + '"]').checked = true;
    }
    if ($("title").value === lastApplied.title) $("title").value = lastApplied.previousTitle;
    if ($("detail").value === lastApplied.detail) $("detail").value = lastApplied.previousDetail;
    lastApplied = null;
  }
  function clearTriageResult() {
    recommendation="";
    assessmentHint();
    $("nextAI").hidden=true;
    assessmentToken = "";
    setEmergency(false, "manual");
    clearAppliedResult();
    $("aiOut").hidden = true;
    $("aiOut").textContent = "";
    if(!cooldowns.has("aiBtn"))$("aiStatus").textContent = "";
    lastTriagedStory = null;
    currentAssessmentSource = "manual";
    preflightEmergency();
  }
  function showAi(r, aiUnavailable) {
    var out = $("aiOut"), html = "";
    const ready=!r.needs_clarification && r.classification_source!=="manual_required" && !r.emergency;
    const label=r.rule_corrected&&!aiUnavailable?"Inayos na mungkahi":
      r.classification_source==="ai"?"Mungkahi ng AI":"Mungkahi batay sa mga tuntunin";
    recommendation=ready?label+" - "+[CAT[r.category]?.label,r.subcategory_label,URG[r.urgency]].filter(Boolean).join(", ")+".":"";
    $("nextAI").hidden=!ready;
    if(ready)html="<h3>"+label+"</h3>";
    if (aiUnavailable) {
      const notice={
        network:"Hindi makakonekta sa AI. Suriin ang koneksiyon.",
        invalid_response:"Hindi magamit ang sagot ng AI dahil kulang o mali ang format.",
        unavailable:"Pansamantalang hindi available ang AI."
      }[aiUnavailable];
      html += '<div class="notice notice-warning">'+esc(notice)+(r.classification_source==="manual_required"?
        " Punan ang form nang mano-mano.":" Ginamit ang lokal na pagsusuri.")+"</div>";
    }
    if (r.rule_corrected && !aiUnavailable && (r.classification_source === "ai" || r.classification_source === "rule_based")) {
      html += '<div class="notice notice-info">Inayos ng sistema ang mungkahi ng AI batay sa mga tuntunin. Suriin ang resulta.</div>';
    } else if (!aiUnavailable && r.classification_source==="manual_required" && !r.needs_clarification) {
      html += '<div class="notice notice-info">Punan ang form at piliin ang uri at antas ng concern.</div>';
    }
    if (r.needs_clarification) {
      html += '<div class="notice notice-caution">' + esc(r.clarification_message || "Pakilinaw ang problema.") + "</div>";
    } else if (r.classification_source !== "manual_required") {
      var cat = CAT[r.category] || CAT.iba;
      html += '<dl class="assessment"><dt>Uri ng concern</dt><dd>' + esc(cat.label) +
        '</dd><dt>Partikular na problema</dt><dd>' + esc(r.subcategory_label||"Hindi pa tinukoy") +
        '</dd><dt>Antas ng pagkaapurahan</dt><dd>';
      if (URG[r.urgency]) {
        html += '<span class="level ' + esc(r.urgency) + '">' + esc(URG[r.urgency]) + '</span>';
      } else {
        html += 'Piliin sa susunod na hakbang.';
      }
      html += '</dd>';
      if (r.urgency_reason) html += '<dt>Dahilan ng pagkaapurahan</dt><dd>' + esc(r.urgency_reason) + '</dd>';
      if (r.office) html += '<dt>Iminungkahing tanggapan</dt><dd>' + esc(r.office) + '</dd>';
      html += '</dl>';
    }
    if (!r.needs_clarification && r.category && !$("location").value) {
      html += '<div class="note">Saan ito nangyayari? Piliin ang lugar sa form.</div>';
    }
    if (r.multiple_concerns && !r.needs_clarification) {
      html += '<div class="clarification">Maaaring higit sa isang concern ito. Mas malinaw kung magkakahiwalay ang report.</div>';
    }
    if (r.emergency && r.tips) r.tips = r.tips.filter(function (t) { return !/911/.test(t); });
    if (r.tips && r.tips.length) html += "<div><strong>Mga paalala</strong></div><ul>" + r.tips.map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") + "</ul>";
    if(ready)html+='<p class="hint">'+(r.classification_source==="ai"?"Mungkahi lamang ito ng AI. ":"")+
      'Suriin at baguhin ang detalye kung kailangan. Ang opisyal ng barangay ang gagawa ng pinal na pagtatasa.</p>';
    out.innerHTML = html; out.hidden = false;
    if(!document.querySelector("dialog[open]") && stage===1 &&
       $("step1").getBoundingClientRect().bottom>0 && $("step1").getBoundingClientRect().top<innerHeight){
      (currentEmergency?$("emergencyNotice"):out).scrollIntoView({block:"start"});
    }
  }
  function acceptAssessment(r) {
    assessmentToken = r.assessment_token || "";
    evidenceToken = assessmentToken;
    var currentText = [$("story").value, $("title").value, $("detail").value].join("\n");
    var localEmergency = hasImmediateEmergency(currentText);
    if (r.emergency || localEmergency) {
      setEmergency(true, r.emergency_source || (localEmergency ? "rule_based" : "ai"));
    } else {
      setEmergency(false, r.emergency_source || "manual");
    }
    currentAssessmentSource = r.assessment_source || r.classification_source || "manual";
  }
  async function applyResult(r,signal) {
    if (r.needs_clarification || r.classification_source === "manual_required") return;
    var category = CAT[r.category] ? r.category : "iba";
    var u = URG[r.urgency] ? r.urgency : null;
    const current = document.querySelector('input[name="urg"]:checked');
    const proposed={cat:r.category,title:r.title,detail:r.summary,location:r.location,place:r.landmark};
    const conflicts=Object.entries(proposed).some(([id,value])=>value && $(id).value && $(id).value!==value)
      || (u && current && current.value!==u);
    if(conflicts)ctl.restoreFocus=true;
    if(conflicts && !await confirmChange("Palitan ang kasalukuyang detalye?",
      "May nailagay ka na sa form. Maaari mong gamitin ang bagong mungkahi o panatilihin ang kasalukuyang detalye.",
      "Gamitin ang mungkahi",$("aiBtn"))){
      assessmentToken="";currentAssessmentSource="manual";
      return;
    }
    if(signal.aborted)return;
    clearAppliedResult();
    if(r.location && Array.from($("location").options).some(o=>o.value===r.location)) $("location").value=r.location;
    if(r.landmark) $("place").value=r.landmark;
    lastApplied = {
      category: category, previousCategory: $("cat").value,
      urgency: u, previousUrgency: document.querySelector('input[name="urg"]:checked')
        ? document.querySelector('input[name="urg"]:checked').value : "",
      title: String(r.title || "").slice(0, 90), previousTitle: $("title").value,
      detail: String(r.summary || "").slice(0, 800), previousDetail: $("detail").value
    };
    if(u && current && current.value!==u)residentUrgency=null;
    if (r.category && CAT[r.category]) $("cat").value = category;
    if (u) document.querySelector('input[name="urg"][value="' + u + '"]').checked = true;
    if (r.title) $("title").value = lastApplied.title;
    if (r.summary) $("detail").value = lastApplied.detail;

  }
  $("aiBtn").addEventListener("click", async function () {
    var story = $("story").value.trim();
    if (!story) {
      $("aiStatus").textContent = "Isulat muna kung ano ang nangyari.";
      $("story").focus();
      return;
    }
    $("nextAI").hidden=true;
    $("aiOut").hidden=true;
    $("aiOut").textContent="";
    ctl = new AbortController(); var pending = ctl; activeStory = story; setAiBusy(true); $("aiStatus").textContent = "Binabasa ang kuwento mo...";
    try {
      var r = await api("POST", "/api/ai/triage", {
        story: story, name: $("anon").checked ? "" : $("name").value.trim(), phone: $("phone").value.trim()
      }, ctl.signal);
      if (pending.signal.aborted || $("story").value.trim() !== story) return;
      if (!r || typeof r !== "object") throw { code: "invalid_json" };
      if(r.reportable===false){
        setEmergency(!!r.emergency,r.emergency_source);
        lastTriagedStory=story;
        $("aiStatus").textContent=r.emergency?"":r.clarification_message;
        if(r.emergency)$("emergencyNotice").scrollIntoView({block:"center"});
        return;
      }
      acceptAssessment(r);
      await applyResult(r,pending.signal);
      if(pending.signal.aborted)return;
      showAi(r, false);
      lastTriagedStory = story;
      $("aiStatus").textContent = "";
    } catch (e) {
      var code = e && (e.name === "AbortError" ? "cancelled" : e.code);
      if (pending.signal.aborted || code === "cancelled") $("aiStatus").textContent = "";
      else if (r && typeof r === "object") {
        $("aiStatus").textContent = "Hindi maipakita ang resulta. Suriin at punan ang form nang mano-mano.";
      } else if (e.status===429 || code==="rate_limited") {
        countdown("aiBtn","aiStatus",e.retry,code);
      } else if (e && e.fallback) {
        if ($("story").value.trim() !== story) return;
        var fallback = e.fallback;
        acceptAssessment(fallback);
        await applyResult(fallback,pending.signal);
        if(pending.signal.aborted)return;
        showAi(fallback, e.failure||"unavailable");
        lastTriagedStory = story;
        $("aiStatus").textContent = "";
      } else {
        $("aiStatus").textContent = e.feedback || (e.status || code==="invalid_json" ?
          "Hindi magamit ang tugon. Suriin ang kuwento at subukan muli." :
          "Hindi makuha ang tugon ng application. Suriin ang koneksiyon bago magsumite.");
      }
    } finally {
      setAiBusy(false);
      if(pending.restoreFocus && stage===1)$("aiBtn").focus({preventScroll:true});
      ctl = null; activeStory = null;
    }
  });
  $("aiStop").addEventListener("click", function () { if (ctl) ctl.abort(); });
  $("story").addEventListener("input", function () {
    storyCount();
    evidenceToken = "";
    if (activeStory !== null && this.value.trim() !== activeStory && ctl) ctl.abort();
    if (lastTriagedStory !== null && this.value.trim() !== lastTriagedStory) clearTriageResult();
    preflightEmergency();
  });
  ["title", "detail"].forEach(function (id) {
    $(id).addEventListener("input", function () {
      if (ctl) ctl.abort();
      if (lastTriagedStory !== null) {
        lastApplied = null;
        clearTriageResult();
      }
      currentAssessmentSource = "manual";
      preflightEmergency();
    });
  });
  $("cat").addEventListener("change", function () {
    currentAssessmentSource = "manual";
  });
  document.querySelectorAll('input[name="urg"]').forEach(function (radio) {
    radio.addEventListener("click", function () {
      currentAssessmentSource = "manual";
      residentUrgency = this.value;
    });
  });

  /* ---------- submit ---------- */
  var submitting = false;
  $("anon").addEventListener("change",function(){
    $("name").disabled=this.checked;
  });
  $("phone").addEventListener("input", function () {
    if (!validPhone(this.value)) return;
    this.removeAttribute("aria-invalid");
    if ($("formErr").textContent === PHONE_ERROR) $("formErr").textContent = "";
  });

  let requestId="", requestBody="";
  $("form").addEventListener("submit", async function (e) {
    e.preventDefault();
    if(currentEmergency)$("emergencyNotice").scrollIntoView({block:"center"});
    if (submitting || currentEmergency) return;
    if(stage===1)return;
    if (cooldowns.has("submitBtn")) return;
    var err = $("formErr"); err.textContent = "";
    var title = $("title").value.trim(), detail = $("detail").value.trim(), location = $("location").value;
    if(!location)return invalid("location","Piliin ang lugar.");
    if(!$("cat").value)return invalid("cat","Piliin ang uri ng concern.");
    const urgencyChoice=document.querySelector('input[name="urg"]:checked');
    if(!urgencyChoice)return invalid("u1","Piliin ang pagkaapurahan ng concern.");
    if(title.length<4)return invalid("title","Maglagay ng pamagat na may apat o higit pang karakter.");
    if(!detail)return invalid("detail","Dagdagan ang detalye para maintindihan ng barangay.");
    const phone=normalizePhone($("phone").value);
    if(!validPhone(phone))return invalid("phone",PHONE_ERROR);
    $("phone").removeAttribute("aria-invalid");
    var source = currentAssessmentSource === "ai" || currentAssessmentSource === "rule_based"
      ? currentAssessmentSource : "manual";
    var rec = {
      category: $("cat").value, urgency: urgencyChoice.value,
      title: title, detail: detail, originalStory: $("story").value.trim() || detail,
      location: location, place: $("place").value.trim(), phone: phone,
      hideName: $("anon").checked,
      name: $("anon").checked ? "" : $("name").value.trim(),
      emergency: currentEmergency, assessmentSource: source,
      residentUrgency: residentUrgency, assessmentToken: assessmentToken, evidenceToken: evidenceToken
    };
    if (ctl) ctl.abort();
    const body=JSON.stringify(rec);
    if(stage!==3 || reviewBody!==body || e.submitter!==$("submitBtn")){
      reviewBody=body;
      review(rec);
      return;
    }
    $("editDetails").disabled=true;
    $("submitBtn").setAttribute("aria-busy","true");
    if(body!==requestBody){
      requestId=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,"0")).join("");
      requestBody=body;
    }
    rec.requestId=requestId;
    var btn = $("submitBtn"); submitting = true; btn.disabled = true;
    try {
      var saved = await api("POST", "/api/concerns", rec);

      requestBody=requestId=reviewBody="";
      $("reportIntro").hidden=true;
      $("summary").replaceChildren();
      $("privateSummary").replaceChildren();
      if (saved.emergency) setEmergency(true, "rule_based");
      $("reviewNotice").hidden = !saved.reviewRequired;
      $("reviewNotice").textContent = (saved.systemUrgency ? "Paunang pagtatasa: " + URG[saved.systemUrgency] + ". " : "") +
        (saved.urgencyReason ? saved.urgencyReason + " " : "") + "Kailangan ng pagsusuri ng opisyal.";
      $("aiOut").hidden = true;
      $("form").hidden = true; $("done").hidden = false; issueReceipt(saved);
      lastBoard = ""; loadConcerns();
    } catch (ex) {
      if (ex && ex.code==="safety_redirect"){setEmergency(true,"rule_based");$("emergencyNotice").scrollIntoView({block:"center"});}
      else if(ex && ex.status===429)countdown("submitBtn","formErr",ex.retry,ex.code);
      else if(ex && ex.feedback)err.textContent=ex.feedback;
      else if(ex && ex.code==="outside_scope")err.textContent="Para sa mga dokumento, makipag-ugnayan sa Barangay Hall. Para sa mga concern sa komunidad ang form na ito.";
      else if (ex && ex.code === "invalid_input") err.textContent = "May laman ng form na hindi tanggap. Suriin ulit.";
      else if (ex && ex.code === "rate_limited") err.textContent = "Masyadong madalas ang pagpapadala. Maghintay sandali.";
      else err.textContent = "Hindi naipadala. Subukan ulit.";
    } finally {
      $("editDetails").disabled=false;
      $("submitBtn").removeAttribute("aria-busy");
      submitting = false; btn.disabled = currentEmergency || cooldowns.has("submitBtn"); }
  });
  const tracker=$("tracker"), result=$("trackResult"), notice=$("trackNotice");
  const dates=new Intl.DateTimeFormat("fil-PH",{timeZone:"Asia/Manila",dateStyle:"medium",timeStyle:"short"});
  let receipt=null, pending=null, idle;
  function visibility(button,show) {
    button.setAttribute("aria-pressed",String(show));
    button.textContent=show?"Itago ang code":"Ipakita ang code";
  }
  function reveal(show) {
    visibility($("showIssued"),show);
    $("issuedCode").textContent=receipt ? (show?receipt.trackingCode:"••••-••••-••••-••••-••••-••••-••••") : "";
  }
  function issueReceipt(saved) {
    receipt=saved;
    $("reportPanel").setAttribute("aria-labelledby","successTitle");
    $("ticketNo").textContent=saved.ticket;
    $("receiptDate").textContent=dates.format(saved.createdAt)+" · "+STATUS[saved.status];
    $("includeSecret").checked=false;
    reveal(false);
    $("reportPanel").scrollIntoView();
    $("successTitle").focus({preventScroll:true});
    activity();
  }
  function forgetReceipt() {
    receipt=null;
    reveal(false);
    $("ticketNo").textContent=$("receiptDate").textContent=$("receiptPrint").textContent=$("copyNote").textContent="";
    $("includeSecret").checked=false;
  }
  $("showIssued").onclick=()=>reveal($("showIssued").getAttribute("aria-pressed")!=="true");
  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      $("copyNote").textContent="";
      toast("Nakopya. Linisin ang clipboard pagkatapos gamitin.");
    } catch {
      $("copyNote").textContent="Hindi makopya nang awtomatiko. Piliin at kopyahin ang teksto.";
    }
  }
  $("copyBtn").onclick=()=>copy(receipt.ticket);
  $("copyCode").onclick=()=>copy(receipt.trackingCode);
  function receiptText() {
    return ["BARANGAY STO. NIÑO","Barangay Concern Desk","",receipt.ticket,$("receiptDate").textContent,
      $("includeSecret").checked?"PRIBADO — Private tracking code: "+receipt.trackingCode:"Hindi kasama ang pribadong code.",
      "","Piliin ang Subaybayan ang Ulat sa homepage. Ilagay ang ticket at pribadong code.",
      "Itago nang ligtas ang resibo. Huwag ibahagi ang code."].join("\n");
  }
  $("downloadReceipt").onclick=()=>{
    const url=URL.createObjectURL(new Blob([receiptText()],{type:"text/plain;charset=utf-8"}));
    const link=document.createElement("a");
    link.download=receipt.ticket+".txt"; link.href=url; link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    $("includeSecret").checked=false;
  };
  $("printReceipt").onclick=()=>{
    $("receiptPrint").textContent=receiptText();
    try { window.print(); } finally { $("receiptPrint").textContent=""; $("includeSecret").checked=false; }
  };
  function showInput(show) {
    $("trackCode").type=show?"text":"password";
    visibility($("trackToggle"),show);
  }
  function clearTracking() {
    if (pending) pending.abort();
    pending=null;
    $("trackForm").reset();
    $("trackCode").value=$("trackTicket").value="";
    $("trackSubmit").disabled=false;
    showInput(false);
    notice.textContent="";
    result.replaceChildren(); result.hidden=true; $("trackFinish").hidden=true;
  }
  function activity() {
    clearTimeout(idle);
    if (tracker.open || receipt) idle=setTimeout(()=>{
      if(receipt && $("confirmDialog").open)$("confirmDialog").close("no");
      clearTracking();
      if (tracker.open) notice.textContent="Nilinis ang detalye dahil sa kawalan ng aktibidad.";
      if (receipt) {
        resetReport();
        $("formErr").textContent="Naisumite na ang ulat. Nilinis ang resibo dahil sa kawalan ng aktibidad.";
      }
    },300000);
  }
  for (const event of ["keydown","pointerdown","input"]) document.addEventListener(event,activity);
  window.addEventListener("beforeunload",e=>{ if(receipt){e.preventDefault();e.returnValue="";} });
  window.addEventListener("pagehide",()=>{
    clearTracking();
    if(receipt) resetReport();
  });
  function openTracking(prefill) {
    clearTracking();
    if (receipt) reveal(false);
    if(!chat.hidden)hideChat(false);
    if (prefill) {
      $("trackTicket").value=receipt.ticket;
      $("trackCode").value=receipt.trackingCode;
    }
    tracker.showModal(); activity();
    $(prefill?"trackSubmit":"trackTicket").focus();
  }
  $("trackOpen").onclick=()=>openTracking(false);
  tracker.addEventListener("close",()=>{
    if(document.activeElement===document.body && $("menuBtn").offsetWidth)$("menuBtn").focus({preventScroll:true});
  });
  $("trackNow").onclick=()=>openTracking(true);
  $("trackToggle").onclick=()=>showInput($("trackCode").type==="password");
  $("trackClear").onclick=()=>{ clearTracking(); $("trackTicket").focus(); };
  $("trackFinish").onclick=$("trackExit").onclick=()=>tracker.close();
  tracker.onclose=clearTracking;
  $("trackForm").oninput=()=>{
    result.replaceChildren();result.hidden=true;$("trackFinish").hidden=true;notice.textContent="";
    if (pending) {pending.abort(); pending=null;$("trackSubmit").disabled=false;}
  };
  function displayProgress(data) {
    function add(tag,text,parent=result) {
      const el=document.createElement(tag);
      el.textContent=text;parent.append(el);return el;
    }
    add("h3",data.ticket);
    const current=add("span",STATUS[data.status]);
    current.className="pill s-"+data.status;
    if(data.category) add("p",[CAT[data.category]?.label,data.location].filter(Boolean).join(" · "));
    add("p","Isinumite noong "+dates.format(data.createdAt));
    add("p","Huling tala · "+dates.format(data.lastUpdate));
    if(data.resolvedAt) add("p","Naresolba noong "+dates.format(data.resolvedAt));
    add("strong","Naitalang progreso");
    const steps=add("ol","");
    for(const e of data.timeline) add("li",(e.reopened?"Muling binuksan · ":"")+STATUS[e.status]+" · "+dates.format(e.at),steps);
    add("strong","Mga mensahe para sa iyo");
    if (!data.updates.length) add("p","Wala pang karagdagang update mula sa barangay.");
    for(const update of data.updates) {
      add("small",dates.format(update.at)); add("p",update.text);
    }
    result.hidden=false; $("trackFinish").hidden=false; result.focus();
  }
  $("trackForm").onsubmit=async e=>{
    e.preventDefault();
    if(pending) return;
    const controller=new AbortController();
    pending=controller;
    result.replaceChildren(); result.hidden=true; $("trackFinish").hidden=true;
    $("trackSubmit").disabled=true;
    notice.textContent="Sinusuri ang ticket…";
    showInput(false);
    try {
      const data=await api("POST","/api/concerns/track",{ticket:$("trackTicket").value,code:$("trackCode").value},controller.signal);
      if (controller!==pending) return;
      $("trackCode").value="";
      notice.textContent="Napatunayan ang ticket.";
      displayProgress(data);
    } catch(err) {
      if (controller===pending) notice.textContent=[401,429].includes(err.status)?err.code:"Hindi makuha ang progreso. Subukan muli.";
    } finally {
      if (controller===pending) { pending=null; $("trackSubmit").disabled=false; }
    }
  };
  $("againBtn").addEventListener("click", async function () {
    if(!await confirmChange("Isara ang resibo?","Nai-save mo na ba ang ticket at pribadong code? Hindi na ito maipapakita muli.","Mag-report ulit"))return;
    clearTracking();
    resetReport();
    goStep(1);
  });
  function resetReport() {
    forgetReceipt();
    requestBody=requestId=""; $("name").disabled=false;
    $("reviewNotice").textContent="";
    $("reportPanel").setAttribute("aria-labelledby","hReport");
    residentUrgency = null; assessmentToken = ""; evidenceToken = "";
    $("form").reset(); $("form").hidden = false; $("done").hidden = true; $("aiOut").hidden = true; $("story").value = "";
    $("cat").value = "";
    lastApplied = null; lastTriagedStory = null;
    recommendation="";
    $("reportIntro").hidden=false;
    $("nextAI").hidden=true;
    $("aiOut").replaceChildren();
    storyCount();
    goStep(1,false);
    currentAssessmentSource = "manual";
    setEmergency(false, "manual");
    if(!cooldowns.has("aiBtn"))$("aiStatus").textContent = "";
    $("phone").removeAttribute("aria-invalid");
  }

 /* ---------- Q&A chat ---------- */
  const chat=$("tulong"),home=chat.parentElement,large=$("chatLarge"),log=$("log"),question=$("q");
  const starters=["Paano mag-report ng concern?","Paano subaybayan ang aking report?",
    "Maaari bang itago ang pangalan ko?","Paano mag-report ng sirang ilaw?","Ano ang ibig sabihin ng status ng report ko?"];
  let topic=null,chatRequest=null,chatIdle;
  function chatButton(text,action){
    const b=document.createElement("button");b.type="button";b.className="chip";b.textContent=text;b.onclick=action;return b;
  }
  function suggest(items){
    $("chips").replaceChildren(...items.map(text=>chatButton(text,()=>{
      if(chatRequest||cooldowns.has("askBtn"))return;
      question.value=text;$("askForm").requestSubmit();
    })));
  }
  function addChat(parent,tag,text,cls=""){
    const el=document.createElement(tag);el.textContent=text;el.className=cls;parent.append(el);return el;
  }
  function resetChat(){
    clearTimeout(chatIdle);
    if(chatRequest)chatRequest.abort();
    chatRequest=null;topic=null;question.value="";log.replaceChildren();
    $("welcome").hidden=false;
    $("askStatus").textContent="";
    if(!cooldowns.has("askBtn"))$("askErr").textContent="";
    $("askBtn").disabled=cooldowns.has("askBtn");$("retryChat").hidden=true;
    suggest(starters);
  }
  function chatActivity(){clearTimeout(chatIdle);chatIdle=setTimeout(resetChat,300000);}
  chat.addEventListener("input",chatActivity);chat.addEventListener("pointerdown",chatActivity);
  window.addEventListener("pagehide",resetChat);
  $("clearChat").onclick=()=>{resetChat();question.focus();};
  const compact=matchMedia("(max-width:1000px), (max-height:475px)");
  const feed=$("chatFeed");
  let returnChatTo=launcher;
  function fitChat(){
    if(!window.visualViewport)return;
    large.style.setProperty("--visual-height",visualViewport.height+"px");
    large.style.setProperty("--visual-top",visualViewport.offsetTop+"px");
  }
  window.visualViewport?.addEventListener("resize",fitChat);
  window.visualViewport?.addEventListener("scroll",fitChat);
  function expandChat(open){
    const top=feed.scrollTop;
    if(open&&!large.open){
      fitChat();
      large.append(chat);
      large.showModal();
    }else if(!open&&large.open){
      large.close();
      home.append(chat);
    }
    const label=open?"Paliitin":"Palakihin";
    $("expandChat").title=label;
    $("expandChat").setAttribute("aria-label",label);
    $("expandChat").setAttribute("aria-expanded",String(open));
    feed.scrollTop=top;
    question.focus({preventScroll:true});
  }
  function openChat(trigger){
    returnChatTo=trigger;
    if(receipt)reveal(false);
    chat.hidden=false;
    launcher.hidden=true;
    launcher.setAttribute("aria-expanded","true");
    expandChat(compact.matches);
    chatActivity();
  }
  function hideChat(restore=true){
    if(large.open)expandChat(false);
    chat.hidden=true;
    launcher.hidden=false;
    launcher.setAttribute("aria-expanded","false");
    layout();
    if(restore){
      const target=returnChatTo.getClientRects().length?returnChatTo:$("menuBtn");
      target.focus({preventScroll:true});
    }
  }
  document.querySelectorAll("[data-chat]").forEach(b=>b.onclick=()=>openChat(b));
  compact.addEventListener("change",()=>{if(!chat.hidden)expandChat(compact.matches);});
  $("minChat").onclick=()=>hideChat();
  $("closeChat").onclick=()=>{hideChat();resetChat();};
  $("expandChat").onclick=()=>expandChat(!large.open);
  large.oncancel=e=>{e.preventDefault();if(compact.matches)hideChat();else expandChat(false);};
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!chat.hidden&&!document.querySelector("dialog[open]"))hideChat();
  });
  question.onkeydown=e=>{
    if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();$("askForm").requestSubmit();}
  };
  $("retryChat").onclick=()=>$("askForm").requestSubmit();
  async function goToReport(draft){
    if(submitting)return;
    const hasDraft=["story","title","detail","cat","location","place"].some(id=>$(id).value.trim())
      || document.querySelector('input[name="urg"]:checked');
    const message=receipt?"Nai-save mo na ba ang ticket at pribadong code? Isasara ang resibo para sa bagong ulat.":
      hasDraft?"Papalitan ang paglalarawan, uri, antas at lugar ng kasalukuyang draft.":"Ililipat ang maikling buod sa form.";
    if(draft.story && !await confirmChange(receipt?"Isara ang resibo?":hasDraft?"Palitan ang kasalukuyang detalye?":"Gamitin ang buod?",
      message+"\n\n"+draft.story+"\n\nSuriin muna bago ipadala.","Gamitin ang mungkahi"))return;
    if(submitting || (receipt&&!draft.story))return;
    hideChat(false);
    if(receipt){clearTracking();resetReport();}
    if(draft.story){
      if(ctl)ctl.abort();
      lastApplied=null;
      for(const id of ["title","detail","story"])$(id).value="";
      clearTriageResult();
      document.querySelectorAll('input[name="urg"]').forEach(r=>{r.checked=false;});
      residentUrgency=null;
      $("story").value=draft.story;
      $("detail").value=draft.story;
      $("title").value=draft.title||draft.story.slice(0,90);
      $("location").value=draft.location;
      $("place").value=draft.landmark;
      $("cat").value=draft.category;
      $("story").dispatchEvent(new Event("input",{bubbles:true}));
    }
    goStep(1);
    if(draft.story)toast("Nailipat ang draft. Suriin muna bago ipadala.");
    $("story").focus({preventScroll:true});
  }
  function showAnswer(data){
    topic=data.topic??null;
    const row=addChat(log,"article","","msg bot");
    const labels={local:"Beripikadong tala · Lokal na FAQ",general:"Pangkalahatang gabay",scope:"Saklaw ng Tulong AI",
      unavailable:"Kailangang kumpirmahin sa barangay",tracking:"Pribadong pagsubaybay",
      emergency:"Agarang paalala",assisted:"May tulong ng AI · "+(data.sources.length?"Beripikadong tala":"Pangkalahatang gabay")};
    addChat(row,"strong",labels[data.mode]);
    if(data.providerError==="provider_rate_limited")countdown("askBtn","askErr",data.retryAfter,data.providerError);
    else if(data.providerError)addChat(row,"small","Hindi magamit ang AI sa sagot na ito.");
    addChat(row,"p",data.text.replace(/\n{2,}/g,"\n"));
    if(data.report)row.append(chatButton("Mag-report ng Concern",()=>goToReport(data.report)));
    if(data.mode==="tracking"||data.tracking)row.append(chatButton("Subaybayan ang Concern",()=>{
      hideChat();openTracking(false);
    }));
    for(const ref of data.sources){
      const d=addChat(row,"details","");
      addChat(d,"summary","Sanggunian · "+ref.title);
      addChat(d,"p",ref.source+"\nHuling beripikasyon · "+dates.format(ref.verifiedAt));
    }
    row.append(chatButton("Kopyahin",async()=>{
      try {await navigator.clipboard.writeText(data.text);$("askStatus").textContent="Nakopya ang sagot.";}
      catch {$("askStatus").textContent="Piliin at kopyahin ang sagot.";}
    }));
    suggest(data.suggestions);
    while(log.children.length>16)log.firstChild.remove();
    feed.scrollBy({top:row.getBoundingClientRect().top-feed.getBoundingClientRect().top-44,
      behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
  }
  resetChat();
  $("askForm").onsubmit=async e=>{
    e.preventDefault();
    const text=question.value.trim();
    if(!text||chatRequest||cooldowns.has("askBtn"))return;
    chatActivity();
    const secret=/(?:[a-hjkmnp-z2-9]{4}[- ]?){7}|09[0-9 -]{9,}|@|password|private code|brg-\d{6}/i.test(text);
    suggest([]);
    const user=addChat(log,"div",secret?"[Pribadong detalye]":text,"msg me");
    question.value="";$("askErr").textContent="";$("retryChat").hidden=true;
    $("welcome").hidden=true;
    feed.scrollTop=feed.scrollHeight;
    $("askStatus").textContent="";
    if(hasImmediateEmergency(text)){
      showAnswer({mode:"emergency",text:$("emergencyNotice").textContent,sources:[],suggestions:[]});
      return;
    }
    const ctl=new AbortController();chatRequest=ctl;$("askBtn").disabled=true;
    $("askStatus").textContent="Sinusuri ang mga sanggunian…";
    try{
      const data=await api("POST","/api/ai/ask",{format:"json",topic,messages:[{role:"user",content:text}]},ctl.signal);
      if(chatRequest!==ctl)return;
      $("askStatus").textContent="";
      showAnswer(data);
    }catch(error){
      if(chatRequest!==ctl)return;
      user.remove();$("askStatus").textContent="";
      if(!secret&&!question.value)question.value=text;
      if(error.status===429)countdown("askBtn","askErr",error.retry,error.code);
      else $("askErr").textContent="Hindi makuha ang sagot. Suriin ang koneksiyon.";
      $("retryChat").hidden=error.status===429||!question.value;
    }finally{
      if(chatRequest===ctl){chatRequest=null;$("askBtn").disabled=cooldowns.has("askBtn");}
    }
  };

  /* ---------- server ---------- */
  var lastBoard = "";
  let loading=false;
  async function loadConcerns() {
    if(loading)return;
    loading=true;
    $("cards").setAttribute("aria-busy","true");
    $("refreshBoard").disabled=true;
    if(!lastBoard)$("boardNote").textContent="Kinukuha ang mga ulat...";

    try {
      var rows = await api("GET", "/api/concerns?public=1");
      if (progress.open && !rows.some(x=>x.ticket===progress.dataset.ticket)) progress.close();
      var s = JSON.stringify(rows);
      if (s !== lastBoard) { lastBoard = s; remote = rows; render(); }
    } catch (e) {
      remote=[];
      lastBoard="";
      if(progress.open)progress.close();
      render();
      $("cards").replaceChildren();
      $("tally").replaceChildren();
      $("boardNote").textContent="Hindi maabot ang server. Pindutin ang I-refresh upang subukan muli.";
    } finally {
      loading=false;
      $("cards").setAttribute("aria-busy","false");
      $("refreshBoard").disabled=false;
    }
  }
  function showAuth(me) {
    $("adminEntry").textContent = me.admin ? "Admin dashboard" : "Admin login";
  }
  async function loadMe() {
    try { var me = await api("GET", "/api/me"); isAdmin = !!me.admin; showAuth(me); }
    catch (e) { isAdmin = false; }

  }
  $("adminEntry").addEventListener("click", function () {
    if (isAdmin) {
      window.location.href = "/admin";
      return;
    }
    $("loginErr").textContent = "";
    $("loginDialog").showModal();
    $("lu").focus();
  });
  $("loginClose").addEventListener("click", function () {
    $("loginDialog").close();
  });
  $("loginForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    $("loginErr").textContent = "";
    $("loginSubmit").disabled = true;
    try {
      await api("POST", "/api/login", { username: $("lu").value.trim(), password: $("lp").value });
      $("lp").value = "";
      window.location.href = "/admin";
    } catch (x) {
      $("loginErr").textContent = x.status === 429 ? "Masyadong maraming subok. Maghintay muna." : "Mali ang username o password.";
    } finally {
      $("loginSubmit").disabled = false;
    }
  });

  loadMe();
  loadConcerns();
  setInterval(loadConcerns, 30000);
  if (new URLSearchParams(window.location.search).get("admin-login") === "1") {
    $("loginDialog").showModal();
    $("lu").focus();
  }
})();
