(function () {
  "use strict";

  var STATUSES = [
    ["natanggap", "Natanggap"],
    ["sinisiyasat", "Sinisiyasat"],
    ["naaksyunan", "Naaksyunan"],
    ["tapos", "Tapos na"]
  ];
  var PRIVACY_STATUSES = [
    ["pending_review", "Naghihintay ng privacy review"],
    ["approved", "Naaprubahan para ilathala"],
    ["restricted", "Limitado sa awtorisadong opisyal"]
  ];
  var URGENCIES = { mababa: "Mababa", katamtaman: "Katamtaman", mataas: "Mataas" };
  var $ = function (id) { return document.getElementById(id); };

  async function api(method, url, body) {
    var response = await fetch(url, {
      method: method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: "same-origin"
    });
    var data;
    try { data = await response.json(); } catch (e) { data = null; }
    if (!response.ok) {
      var error = new Error(data && data.error ? data.error : "request_failed");
      error.status = response.status;
      error.code = data && data.error;
      throw error;
    }
    return data;
  }

  function addCell(row, value, className) {
    var cell = document.createElement("td");
    if (className) cell.className = className;
    cell.textContent = value || "—";
    row.appendChild(cell);
    return cell;
  }

  const categories = {basura:"Basura", kalsada:"Kalsada", ilaw:"Ilaw sa kalye", kapayapaan:"Kapayapaan",
    kalusugan:"Kalusugan", tubig:"Tubig at kuryente", hayop:"Hayop", iba:"Iba pa"};
  const moderationLabels={pending:"Para sa moderasyon",legitimate:"Kinumpirma",duplicate:"Duplicate",
    spam:"Spam",outside:"Hindi saklaw",restored:"Ibinalik",clear:"Walang tanda"};
  const labels = {legacy:"Dating tala", ...URGENCIES, unknown:"Hindi pa natatasa"};

  const form = $("filters"), dialog = $("details");
  let view = "active", group = "", page = 1, requestId = 0, debounce, clockOffset = 0;
  const dateFormat = new Intl.DateTimeFormat("fil-PH", {timeZone:"Asia/Manila", dateStyle:"medium", timeStyle:"short"});
  function formatDate(ms) {
    return Number.isFinite(ms) ? dateFormat.format(new Date(ms)) : "Walang petsa";
  }
  function waiting(c) {
    if (c.status === "tapos") return "Tapos na";
    if (!Number.isFinite(c.createdAt)) return "Walang petsa";
    const minutes = Math.max(0, Math.floor((Date.now() + clockOffset - c.createdAt) / 60000));
    for (const [unit, length] of [["linggo",10080],["araw",1440],["oras",60],["minuto",1]]) {
      if (minutes >= length) return Math.floor(minutes / length) + " " + unit + " na";
    }
    return "Wala pang 1 minuto";
  }
  function node(tag, text, cls) {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }
  function options(select, pairs) {
    pairs.forEach(([value, text]) => select.add(new Option(text, value)));
  }
  options(form.elements.status, STATUSES);
  options(form.elements.category, Object.entries(categories));
  options(form.elements.privacy_status, PRIVACY_STATUSES);

  function overview(stats) {
    const wf = stats.workflow;
    $("totalCount").textContent = stats.total;
    $("receivedCount").textContent = wf.natanggap || 0;
    $("investigatingCount").textContent = wf.sinisiyasat || 0;
    $("resolvedCount").textContent = wf.naaksyunan || 0;
    $("doneCount").textContent = wf.tapos || 0;
    $("activeTotal").textContent = stats.active + " aktibo";
    $("reviewCount").textContent = stats.review;
    document.querySelectorAll("[data-group]").forEach(btn => {
      btn.querySelector("strong").textContent = stats.groups[btn.dataset.group];
    });
    $("legacyNote").hidden=!stats.legacy;
    $("legacyNote").textContent=stats.legacy+" aktibong may dating emergency flag. Kasama sa kabuuan at daloy ng pagproseso, hiwalay sa bilang ng antas.";
  }

  function renderPage(data) {
    page = data.page;
    clockOffset = data.now - Date.now();
    overview(data.overview);
    $("lastUpdate").textContent = "Huling update: " + new Date(data.now).toLocaleTimeString("fil-PH",{timeZone:"Asia/Manila"});
    $("resultCount").textContent = data.total + " tugma · " + data.items.length + " sa pahinang ito";
    $("pageInfo").textContent = "Pahina " + (data.pages ? page : 0) + " / " + data.pages;
    $("prev").disabled = page <= 1;
    $("next").disabled = page >= data.pages;
    $("emptyState").hidden = data.total > 0;
    const rows = $("concernRows");
    const focused = rows.contains(document.activeElement) ? document.activeElement.getAttribute("aria-label") : null;
    rows.replaceChildren();
    data.items.forEach(c => {
      const row = document.createElement("tr");

      const ticket = addCell(row,"","ticket-cell");
      ticket.replaceChildren(node("small",c.ticket),node("strong",c.title));
      addCell(row, categories[c.category] || c.category);
      addCell(row, c.location);
      const badge = addCell(row,"");
      badge.replaceChildren(priority(c));
      if(c.moderation && c.moderation!=="clear") badge.append(node("small",moderationLabels[c.moderation],"risk-review"));
      if (c.reviewRequired) badge.append(node("small","Kailangan ng pagsusuri","risk-review"));
      addCell(row,waiting(c)).append(node("small",formatDate(c.createdAt)));
      addCell(row,"").replaceChildren(statusPill(c));
      const button = node("button","Tingnan","btn alt");
      button.setAttribute("aria-label", "Tingnan ang " + c.ticket);
      button.dataset.ticket = c.ticket;
      button.onclick = () => showDetail(c.ticket);
      addCell(row,"").replaceChildren(button);
      Array.from(row.cells).forEach((cell, i) => cell.dataset.label = document.querySelector(".admin-table thead tr").cells[i].textContent);
      rows.append(row);
      if (focused && focused === button.getAttribute("aria-label")) button.focus({preventScroll:true});
    });
  }

  let sectionName = "dashboard";
  const catalog = JSON.parse(document.body.dataset.catalog);
  function priority(c) {
    const key = c.emergency ? "legacy" : URGENCIES[c.urgency] ? c.urgency : "unknown";
    return node("span", labels[key], "pill " + key);
  }
  function statusPill(c) {
    return node("span", Object.fromEntries(STATUSES)[c.status], "pill " + c.status);
  }
  function setMenu(open) {
    $("sidebar").classList.toggle("open",open);
    $("menu").setAttribute("aria-expanded",open);
    $("scrim").hidden = !open;
    document.querySelector("main").inert = open;
    if (open) $("closeMenu").focus();
    else if ($("menu").offsetWidth) $("menu").focus();
  }
  $("menu").onclick = () => setMenu(true);
  $("closeMenu").onclick = $("scrim").onclick = () => setMenu(false);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !$("scrim").hidden) setMenu(false);
  });
  matchMedia("(max-width:1220px)").addEventListener("change", () => setMenu(false));
  function indicateFilters() {
    const chips = $("filterSummary");
    chips.replaceChildren();
    function chip(text, remove) {
      const b = node("button",text+" ×");
      b.setAttribute("aria-label","Alisin: "+text);
      b.onclick = () => { remove(); changed(); };
      chips.append(b);
    }
    if (group) chip(labels[group], () => { group = ""; });
    document.querySelectorAll("[data-view]").forEach(b => {
      if (b.dataset.view === sectionName) {
        b.setAttribute("aria-current","page");
        $("pageTitle").textContent = b.textContent;
      } else b.removeAttribute("aria-current");
    });
    $("overview").hidden = sectionName !== "dashboard";
    $("adminConcernsTitle").textContent = {active:"Mga aktibong concern",all:"Lahat ng Concern",
      completed:"Mga tapos na concern",review:"Pagsusuri · kasama ang tapos na"}[view];
    document.querySelectorAll("[data-group]").forEach(b => b.setAttribute("aria-pressed",b.dataset.group === group));
    document.querySelectorAll("[data-workflow]").forEach(b => b.setAttribute("aria-pressed",
      b.dataset.workflow ? b.dataset.workflow === form.elements.status.value : view === "all" && !form.elements.status.value));
    $("activeReview").setAttribute("aria-pressed",form.elements.review.value === "yes" && view === "active");
    for (const control of form.elements) {
      if (!control.name || !control.value || control.name === "sort") continue;
      chip(control.name === "search" ? "Hanap: " + control.value :
        control.parentNode.firstChild.textContent + ": " + control.selectedOptions[0].textContent,
        () => { control.value = ""; });
    }
  }

  async function loadDashboard(quiet = false) {
    const id = ++requestId;
    indicateFilters();
    const query = {...Object.fromEntries(new FormData(form)), view, group, page, size:Number($("size").value)};
    if (!quiet) $("resultCount").textContent = "Kinukuha ang mga ulat…";
    $("queue").setAttribute("aria-busy","true");
    try {
      const data = await api("POST","/api/admin/queue",query);
      if (id !== requestId) return;
      $("dashboardError").textContent = "";
      renderPage(data);
    } catch (e) {
      if (id !== requestId) return;
      if (e.status === 401) return location.replace("/?admin-login=1");
      $("dashboardError").textContent = "Hindi ma-update ang listahan. Maaaring luma ang mga tala. I-refresh upang subukan muli.";
      $("resultCount").textContent = "";
    } finally {
      if (id === requestId) $("queue").setAttribute("aria-busy","false");
    }
  }

  function reset(target = "active", lane = "", review = "", status = "") {
    clearTimeout(debounce);
    HTMLFormElement.prototype.reset.call(form);
    view = target;
    group = lane;
    page = 1;
    form.elements.review.value = review;
    form.elements.status.value = status;
    loadDashboard();
  }
  document.querySelectorAll("[data-view]").forEach(b => b.onclick = () => {
    sectionName = b.dataset.view;
    if (!$("scrim").hidden) setMenu(false);
    reset(sectionName==="dashboard" ? "active" : sectionName);
    window.scrollTo(0,0);
  });
  document.querySelectorAll("[data-workflow]").forEach(b=>b.onclick=()=>reset("all","","",b.dataset.workflow));
  document.querySelectorAll("[data-group]").forEach(b => b.onclick = () => reset("active",b.dataset.group));
  $("activeReview").onclick = () => reset("active","","yes");
  $("reset").onclick = () => { $("size").value = "25"; sectionName="dashboard"; reset(); };
  $("refresh").onclick = () => loadDashboard();
  $("prev").onclick = () => { page--; loadDashboard(); };
  $("next").onclick = () => { page++; loadDashboard(); };
  function changed() {
    clearTimeout(debounce);
    page = 1;
    const status = form.elements.status.value;
    if ((view === "active" && status === "tapos") || (view === "completed" && status && status !== "tapos")) {
      view = "all"; group = ""; if (sectionName!=="dashboard") sectionName = "all";
    }
    loadDashboard();
  }
  $("size").onchange = changed;
  form.onchange = e => { if (e.target.name !== "search") changed(); };
  form.onsubmit = e => { e.preventDefault(); changed(); };
  $("searchInput").oninput = () => {
    requestId++;
    clearTimeout(debounce);
    debounce = setTimeout(changed, 300);
  };
  setInterval(() => {
    if (!document.hidden && !dialog.open && $("queue").getAttribute("aria-busy") !== "true") loadDashboard(true);
  },30000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !dialog.open) loadDashboard(true); });

  const tabs = Array.from(dialog.querySelectorAll("[role=tab]"));
  let dirtyModeration=false;
  let ticketOpen = "", dirtyReview = false, dirtyPrivacy = false, dirtyFlow = false, dirtyResident = false, saving = false, detailId = 0;
  function switchTab(tab) {
    tabs.forEach(b => {
      const selected = b === tab;
      $(b.getAttribute("aria-controls")).hidden = !selected;
      b.setAttribute("aria-selected",selected);
      b.tabIndex = selected ? 0 : -1;
    });
    $("detailBody").scrollTop = 0;
    $("editMessage").textContent = $("editError").textContent = "";
  }
  tabs.forEach((b,i) => {
    b.onclick = () => { switchTab(b); b.focus(); };
    b.onkeydown = e => {
      const j = {ArrowLeft:(i+tabs.length-1)%tabs.length,ArrowRight:(i+1)%tabs.length,Home:0,End:tabs.length-1}[e.key];
      if (j !== undefined) { e.preventDefault(); tabs[j].focus(); switchTab(tabs[j]); }
    };
  });
  function mayClose() {
    return !saving && (!(dirtyModeration || dirtyReview || dirtyPrivacy || dirtyFlow || dirtyResident) || confirm("May hindi pa nai-save. Isara at alisin ang mga pagbabago?"));
  }
  $("closeDetail").onclick = $("closeFooter").onclick = () => { if (mayClose()) dialog.close(); };
  dialog.oncancel = e => { if (!mayClose()) e.preventDefault(); };
  window.addEventListener("beforeunload", e => {
    if (dirtyModeration || dirtyReview || dirtyPrivacy || dirtyFlow || dirtyResident || saving) { e.preventDefault(); e.returnValue = true; }
  });
  dialog.onclose = () => {
    detailId++;
    ticketOpen = "";
    dirtyModeration = dirtyReview = dirtyPrivacy = dirtyFlow = dirtyResident = false;
    ["info","assessment","manage","history","detailMeta","detailTitle"].forEach(id => $(id).replaceChildren());
    const opener = Array.from($("concernRows").querySelectorAll("button")).find(b => b.dataset.ticket === lastTicket);
    (opener || $("refresh")).focus({preventScroll:true});
  };
  let lastTicket;
  function section(container, title, entries) {
    const list = document.createElement("dl");
    if (title) container.append(node("h3",title));
    container.append(list);
    for (const [label,value,wide] of entries) {
      const field = node("div","",wide ? "wide" : "");
      field.append(node("dt",label),node("dd",value));
      list.append(field);
    }
    return list;
  }
  const emergencyLabel = flag => flag == null ? "Hindi naitala ang emergency" : flag ? "Dating emergency flag" : "Walang dating flag";
  const levelLabel = level => URGENCIES[level] || "Kailangan ng pagsusuri";
  const sources = {manual:"Mano-mano", ai:"AI", rule_based:"Tuntunin", ai_and_rules:"AI at tuntunin",official:"Opisyal"};
  function summary(a) {
    if (!a) return "Walang hiwalay na rekomendasyon ng AI";
    return [categories[a.category] || "Hindi naitalang uri", catalog[a.category]?.[a.subcategory]?.label,
      levelLabel(a.urgency),emergencyLabel(a.emergency)].filter(Boolean).join(" · ");
  }
  function meta(c) {
    $("detailMeta").replaceChildren(node("strong",c.ticket),priority(c),statusPill(c));
  }
  function renderInfo(concern) {
    const [number, title, detail, name, phone] = [concern.ticket, concern.title, concern.detail, concern.name, concern.phone];
    const pendingModeration=dirtyModeration && $("modSave")?.form;
    $("info").replaceChildren();
    $("detailTitle").textContent = title;
    $("detailMeta").setAttribute("aria-label",number);
    const overview = section($("info"),"",[
      ["Uri",categories[concern.category] || "Hindi naitala ang uri"],
      ["Partikular na problema",concern.subcategory || "Hindi naitala ang partikular na problema"],
      ["Lugar",concern.location || "Hindi naitala ang lugar"],
      ["Palatandaan",concern.place || "Walang ibinigay na palatandaan"],
      ["Isinumite (PH)",formatDate(concern.createdAt)],["Paghihintay",waiting(concern)],
      ["Orihinal na kuwento",concern.originalStory || "Walang hiwalay na orihinal na kuwento",true],
      ["Isinumiteng paglalarawan",detail || "Walang paglalarawan",true]
    ]);
    overview.children[5].querySelector("dd").id = "detailWaiting";
    const reporter = section($("info"),"Nag-ulat · para sa opisyal lamang",[
      ["Pangalan",concern.hideName ? "Piniling hindi magpakilala" : name || "Walang ibinigay na pangalan"],
      ["Pagpili ng residente",concern.hideName == null ? "Walang naitalang pagpili" :
        concern.hideName ? "Itago ang pangalan" : "Hindi piniling itago"],
      ["Cellphone",phone || "Walang nakatalang numero"]
    ]);
    const phoneCell = reporter.lastElementChild.lastElementChild;
    if (!concern.phone) phoneCell.classList.add("phone-missing");
    if(pendingModeration)$("info").append(pendingModeration);
    else renderModeration(concern);
  }
  function renderModeration(c){
    const form=node("form","","review-form");
    const title=node("h3","Moderasyon (pribado)");
    const log=node("div","");
    const action=selectField("modAction",[["","Pumili ng pasya"],["confirm","Lehitimong concern"],
      ["duplicate","Duplicate"],["spam","Spam"],["outside","Hindi saklaw"],["restore","Ibalik"]],"");
    action.required=true;
    const reason=node("textarea","");
    reason.id="modReason"; reason.required=true; reason.maxLength=1000;
    const save=node("button","Itala ang pasya","primary");
    save.id="modSave"; save.type="submit";
    const message=node("p",""); message.setAttribute("role","status");
    const choice=node("label","Pasya");choice.append(action);
    const note=node("label","Dahilan ng pasya");note.append(reason);
    function history(){
      title.textContent="Moderasyon (pribado) - "+moderationLabels[c.moderation];
      log.replaceChildren();
      for(const e of c.moderationHistory){
        log.append(node("p",(e.reviewer||"Sistema")+" / "+formatDate(e.at)+" / "+
          moderationLabels[e.previous]+" -> "+moderationLabels[e.state]+" / "+e.reason));
      }
    }
    history();
    form.append(title,node("small","Hiwalay sa antas, katayuan at paglalathala. Suriin din ang privacy kung kailangan."),
      log,choice,note,save,message);
    $("info").append(form);
    form.oninput=()=>{dirtyModeration=true;};
    form.onsubmit=async e=>{
      e.preventDefault();
      if(saving || !confirm("Itala ang pribadong pasya sa moderasyon?"))return;
      saving=true;save.disabled=true;
      try{
        const result=await api("POST","/api/admin/concerns/"+encodeURIComponent(c.ticket)+"/moderation",
          {action:action.value,reason:reason.value.trim(),event:c.moderationHistory[0]?.id||0});
        Object.assign(c,result);
        dirtyModeration=false;form.reset();history();message.textContent="Naitala ang pasya.";
        await loadDashboard(true);
      }catch(err){
        message.textContent=err.status===409?"May bagong pasya. Buksan muli ang ulat.":
          "Suriin ang pasya at maglagay ng malinaw na dahilan.";
      }finally{saving=false;save.disabled=false;}
    };
  }
  function selectField(id, choices, selected) {
    const control = node("select","");
    control.id = id;
    options(control, choices);
    control.value = selected || "";
    return control;
  }
  function renderAssessment(c) {
    const panel = $("assessment");
    panel.replaceChildren();
    const last = c.reviews[0];
    section(panel,"Epektibong pagsusuri",[
      ["Uri",categories[c.category] || "Hindi natukoy"],
      ["Partikular na problema",c.subcategory || "Hindi naitala ang partikular na problema"],
      ["Apurahan",levelLabel(c.urgency)],
      ...(c.emergency || !c.emergencyKnown ? [["Dating tala",emergencyLabel(c.emergencyKnown ? c.emergency : null)]]:[]),
      ["Pagsusuri",c.reviewRequired ? "Kailangan ng pagsusuri" : last ? "Nasuri ng opisyal" : "Walang nakabinbing pagsusuri"],
      ["Tanggapan (mungkahi)",c.office || "Walang naitalang mungkahi"],
      ...(last ? [["Huling pagsusuri",last.reviewer+" · "+formatDate(last.at)+" · "+(last.reason || "Kinumpirma"),true]] : [])
    ]);
    const controls = node("div","","bar");
    const confirmBtn = node("button","Kumpirmahin ang Pagsusuri","primary");
    confirmBtn.id = "confirmReview";
    confirmBtn.disabled = !c.reviewRequired || !c.emergencyKnown || !URGENCIES[c.urgency] || !categories[c.category];
    const edit = node("button","Baguhin ang Pagsusuri");
    edit.id = "correctReview";
    const flagBtn = node("button","Suriin ang dating tala","danger");
    flagBtn.id = "emergencyReview";
    controls.append(confirmBtn,edit);
    if(c.emergency||!c.emergencyKnown)controls.append(flagBtn);
    const box = node("form","","review-form");
    box.hidden = true;
    box.oninput = () => { dirtyReview = true; };
    panel.append(controls,box);
    if (c.reviewRequired && confirmBtn.disabled) panel.append(node("small","Itala muna ang kulang na uri, antas o pagrepaso ng dating tala."));
    const history = node("details","","history");
    history.append(node("summary","Mga naunang pasya ("+c.reviews.length+")"));
    for (const item of c.reviews) {
      history.append(node("p",item.reviewer+" · "+formatDate(item.at)+" · "+(item.reason || "Kinumpirma")),
        node("small",summary(item.previous)+" → "+summary(item.reviewed)));
    }
    section(panel,"Pinagmulan at orihinal na datos",[
      ["Pinili ng residente",URGENCIES[c.residentUrgency] || "Walang naitalang antas"],
      ["Sistema",URGENCIES[c.systemUrgency] || "Walang hiwalay na pagtatasa"],
      ["Batayan",sources[c.assessmentSource] || "Hindi naitala ang pinagmulan"],
      ...(c.original.emergency ? [["Batayan ng dating flag",sources[c.emergencySource] || "Hindi naitala ang batayan",true]]:[]),
      ["Dahilan ng sistema",c.urgencyReason || "Walang naitalang paliwanag",true],
      ["Orihinal na tala",summary(c.original),true],
      ["Orihinal na mungkahi ng AI",summary(c.aiRecommendation),true]
    ]);
    panel.append(history);
    async function submit(payload) {
      if (saving) return;
      saving = true;
      $("editError").textContent = "";
      $("editMessage").textContent = "Sine-save ang pagsusuri…";
      $("detailBody").inert = true;
      try {
        const url = "/api/admin/concerns/" + encodeURIComponent(c.ticket);
        const saved=await api("POST", url+"/reviews", {version:c.version,...payload});
        dirtyReview = false;
        await loadDashboard();
        const fresh = await api("GET",url);
        if (fresh.version!==saved.version) throw {code:"stale_review"};
        Object.assign(c, fresh);
        renderHistory(c);
        if (!dirtyFlow) $("manage").querySelector(".workflow").replaceWith(workflow(c));
        meta(c); renderInfo(c); renderAssessment(c);
        $("detailBody").scrollTop = 0;
        $("tab-assessment").focus();
        $("editMessage").textContent = "Naitala ang pagsusuri. Na-update ang priyoridad.";
      } catch(e) {
        if (e.status === 401) return location.replace("/?admin-login=1");
        $("editMessage").textContent = "";
        $("editError").textContent = ({
          stale_review:"May mas bagong pagbabago sa concern na ito. Kopyahin ang iyong dahilan at buksan muli ang ulat.",
          reason_required:"Magbigay ng malinaw na dahilan (dalawang salita at sampung titik man lang).",
          emergency_conflict:"Suriin muna ang dating tala bago baguhin ang antas.",
          assessment_incomplete:"Kumpletuhin muna ang uri, antas at dating tala.",
          invalid_review:"Pumili ng pagbabago bago mag-save."
        })[e.code] || "Hindi makumpirma ang pag-save. Suriin muli ang tala.";
      } finally { saving = false; $("detailBody").inert = false; }
    }
    confirmBtn.onclick = () => {
      if (confirm("Kumpirmahin ang kasalukuyang pagsusuri ng "+c.ticket+"?")) submit({action:"confirm"});
    };
    function openForm(isFlag) {
      box.replaceChildren();
      controls.hidden = true;
      box.hidden = false;
      const fields = node("div","","queue-fields");
      box.append(node("h3",isFlag ? "Pagrepaso ng dating tala" : "Pagwawasto ng pagsusuri"),
        node("small","Kasalukuyan: "+summary({...c,subcategory:c.subcategoryCode,emergency:c.emergencyKnown ? c.emergency : null})),fields);
      const reason = node("textarea","");
      reason.id = "correctionReason";
      reason.required = true;
      reason.maxLength = 1000;
      reason.rows = 2;
      let values;
      if (isFlag) {
        const choices=[["false","Kumpirmahing saklaw ng non-emergency na proseso"]];
        const flag = selectField("newEmergency",choices,choices[0][0]);
        flag.required = true;
        const explicit = node("input","");
        explicit.type = "checkbox"; explicit.required = true; explicit.id = "explicit";
        fields.append(makeField("Pasya",flag),makeField("Kinukumpirma ko ang pagbabago ng emergency.",explicit));
        box.append(node("small","Ang pag-alis ng emergency flag ay hindi nagpapababa ng antas. Hiwalay ang pagwawasto ng apurahan."));
        values = () => ({action:"emergency",explicit:explicit.checked,emergency:flag.value==="true"});
      } else {
        const category = selectField("correctCategory",Object.entries(categories),c.category);
        const subtype = node("select","");
        subtype.id = "correctSubtype";
        const level = selectField("correctUrgency",Object.entries(URGENCIES),c.urgency);
        level.disabled = c.emergency && !!URGENCIES[c.urgency];
        category.required = subtype.required = level.required = true;
        const office = node("small","");
        function route() { office.textContent = catalog[category.value]?.[subtype.value]?.office || "Pumili ng subcategory"; }
        function populate() {
          subtype.replaceChildren(new Option("Piliin ang problema",""));
          options(subtype,Object.entries(catalog[category.value] || {}).map(([key,item])=>[key,item.label]));
          if (category.value===c.category && c.subcategoryCode) subtype.value=c.subcategoryCode;
          route();
        }
        category.onchange=populate; subtype.onchange=route; populate();
        fields.append(makeField("Uri",category),makeField("Partikular na problema",subtype),makeField("Apurahan",level),makeField("Mungkahing tanggapan",office));
        values=()=>({action:"correct",category:category.value,subcategory:subtype.value,urgency:level.value});
      }
      const cancel=node("button","Kanselahin");
      cancel.type="button";
      cancel.onclick=()=>{
        if (dirtyReview && !confirm("Alisin ang hindi pa nai-save na pagsusuri?")) return;
        dirtyReview=false; box.hidden=true; controls.hidden=false; edit.focus();
      };
      const save=node("button","I-save ang pasya","primary");
      save.id="saveAssessment";
      const actions=node("div","","bar");
      actions.append(cancel,save);
      box.append(makeField("Dahilan ng pagbabago (kailangan)",reason),actions);
      box.onsubmit=e=>{e.preventDefault();submit({...values(),reason:reason.value.trim()});};
      fields.querySelector("select").focus();
      $("detailBody").scrollTop = box.offsetTop - $("detailBody").offsetTop - 12;
    }
    edit.onclick=()=>openForm(false);
    flagBtn.onclick=()=>openForm(true);
  }

  async function showDetail(ticket) {
    const id = ++detailId;
    lastTicket = ticketOpen = ticket;
    $("detailTitle").textContent = ticket;
    $("info").textContent = "Kinukuha ang detalye…";
    switchTab(tabs[0]);
    dialog.showModal();
    tabs[0].focus();
    try {
      const concern = await api("GET","/api/admin/concerns/"+encodeURIComponent(ticket));
      if (!dialog.open || id !== detailId) return;
      clockOffset=concern.now-Date.now();
      meta(concern); renderInfo(concern); renderAssessment(concern);
      renderHistory(concern);
      const privacyCell = $("manage");
      privacyCell.append(workflow(concern));
      var currentPrivacy = document.createElement("small");
      currentPrivacy.id="privacyLabel";
      var privacyLabel = PRIVACY_STATUSES.filter(function (item) {
        return item[0] === concern.privacyStatus;
      })[0];
      currentPrivacy.textContent = privacyLabel ? privacyLabel[1] : PRIVACY_STATUSES[0][1];
      privacyCell.appendChild(currentPrivacy);

      var editor = document.createElement("section");
      editor.oninput=()=>{ dirtyPrivacy=true; };
      editor.className = "privacy-editor";
      var editorSummary = document.createElement("h3");
      editorSummary.textContent = "Suriin / ihanda ang public version";
      editor.appendChild(editorSummary);

      var privacySelect = document.createElement("select");
      privacySelect.setAttribute("aria-label", "Publication status ng " + concern.ticket);
      PRIVACY_STATUSES.forEach(function (item) {
        var option = document.createElement("option");
        option.value = item[0];
        option.textContent = item[1];
        option.selected = item[0] === (concern.privacyStatus || "pending_review");
        privacySelect.appendChild(option);
      });
      editor.appendChild(makeField("Privacy status", privacySelect));
      var publicTitle = document.createElement("input");
      publicTitle.type = "text";
      publicTitle.maxLength = 90;
      publicTitle.value = concern.publicTitle || "";
      editor.appendChild(makeField("Public-safe na pamagat", publicTitle));
      var publicSummary = document.createElement("textarea");
      publicSummary.maxLength = 800;
      publicSummary.value = concern.publicSummary || "";
      editor.appendChild(makeField("Public-safe na buod", publicSummary));
      var publicUpdates = document.createElement("textarea");
      publicUpdates.maxLength = 2000;
      publicUpdates.value = concern.publicUpdates || "";
      editor.appendChild(makeField("Public-safe na opisyal na update", publicUpdates));
      var internalRemarks = document.createElement("textarea");
      internalRemarks.maxLength = 2000;
      internalRemarks.value = concern.internalRemarks || "";
      editor.appendChild(makeField("Internal remarks (admin lang)", internalRemarks));

      const milestone=node("input","");
      milestone.id="milestone"; milestone.type="checkbox";
      editor.append(makeField("Idagdag ang status kahit walang bagong update",milestone));
      var privacyHint = document.createElement("small");
      privacyHint.className = "note";
      privacyHint.textContent = "Mananatiling pribado ang report hanggang maaprubahan. Huwag ilagay ang pangalan, numero, address, landmark, o sensitibong detalye sa public fields.";
      editor.appendChild(privacyHint);
      var saveButton = document.createElement("button");
      saveButton.type = "button";
      saveButton.className = "btn";
      saveButton.textContent = "I-save ang privacy review";
      saveButton.addEventListener("click", function () {
        if (privacySelect.value==="approved" && !confirm("Ilathala ang nasuring pamagat, buod at update? Kasama ang kasalukuyang status sa unang pag-apruba at sa bagong update.")) return;
        saveButton.disabled = true;
        editor.inert = true;
        saveManagement(concern, {
          approveMilestone:milestone.checked,
          privacyStatus: privacySelect.value,
          publicTitle: publicTitle.value,
          publicSummary: publicSummary.value,
          publicUpdates: publicUpdates.value,
          internalRemarks: internalRemarks.value
        },"Na-save ang privacy review.").finally(() => { saveButton.disabled = false; editor.inert = false; });
      });
      editor.appendChild(saveButton);
      privacyCell.appendChild(editor);
      if (concern.canMessage) privacyCell.append(residentEditor(concern));
    } catch (e) {
      if (e.status === 401) return location.replace("/?admin-login=1");
      $("info").textContent = "Hindi makuha ang detalye. Subukan muli.";
    }
  }

  function makeField(labelText, control) {
    var label = document.createElement("label");
    label.textContent = labelText;
    label.appendChild(control);
    return label;
  }

  const statusNames=Object.fromEntries(STATUSES), privacyNames=Object.fromEntries(PRIVACY_STATUSES);
  function duration(ms) {
    if (ms == null || ms<0) return "Hindi naitala";
    const m=Math.floor(ms/60000);
    return m ? [Math.floor(m/60) ? Math.floor(m/60)+" oras" : "", m%60 ? m%60+" minuto" : ""].filter(Boolean).join(" at ") : "Wala pang 1 minuto";
  }
  function renderHistory(c) {
    const panel=$("history"), m=c.metrics, selected=$("activityFilter")?.value;
    panel.replaceChildren();
    const entries=[["Isinumite",formatDate(c.createdAt)],["Unang naitalang pagsisiyasat",duration(m.investigation)],
      ["Unang naitalang aksyon",duration(m.action)],["Paghihintay mula sa pagsumite",m.active?duration(m.waiting):"Tapos na"]];
    if (m.cycleWaiting!==m.waiting) entries.push(["Mula sa muling pagbukas",duration(m.cycleWaiting)]);
    for (const r of m.resolutions) entries.push(["Pagresolba "+r.cycle+" · "+formatDate(r.at),
      duration(r.lifetime)+" mula sa pagsumite · "+duration(r.duration)+" sa siklong ito",true]);
    section(panel,"Oras ayon sa tala",entries);
    panel.append(node("small","Batay sa naitalang pagbabago sa status. Hindi nito pinatutunayan ang oras ng aktuwal na pagtugon."));
    const filter=selectField("activityFilter",[["","Lahat ng Aktibidad"],["status","Pagbabago ng Status"],
      ["assessment","Pagsusuri"],["publication","Paglalathala"],["resident","Para sa nag-ulat"]],selected);
    const list=node("ol","","timeline");
    panel.append(makeField("Ipakitang aktibidad",filter),list);
    const kinds={submitted:"Isinumite",baseline:"Dating status sa migrasyon",advance:"Pag-usad",skip:"Paglaktaw",
      return:"Balik sa pagsisiyasat",reopen:"Muling binuksan",correction:"Pagwawasto ng tala",
      confirm:"Kinumpirma",correct:"Pagwawasto ng pagsusuri",emergency:"Pasya sa emergency"};
    filter.onchange=()=>{
      list.replaceChildren();
      for (const e of c.activity) {
        if (filter.value && e.group!==filter.value) continue;
        const li=node("li","","event-"+(e.kind==="reopen"?"reopen":e.status||e.group));
        const line=(name,value)=>{ if(value) li.append(node("p",name+" · "+value)); };
        const title=e.group==="resident"?(e.withdrawn?"Binawi ang mensahe #"+e.withdrawn:"Update sa nag-ulat #"+e.messageId):
          e.group==="assessment"?kinds[e.action]:e.group==="publication"?"Paglalathala":
          kinds[e.kind]+" · "+(e.previous?statusNames[e.previous]+" → ":"")+(statusNames[e.status]||"Hindi naitala")+" · Siklo "+e.cycle;
        li.append(node("strong",(e.kind==="reopen"?"↻ ":"● ")+title),
          node("small",formatDate(e.at)+" · "+(e.actor || (e.kind==="submitted"?"Pagsumite ng residente":"Hindi kilala"))));
        if (e.group==="assessment") line("Pasya",summary(e.previous)+" → "+summary(e.reviewed));
        if (e.group==="publication") {
          line("Pagkapribado",privacyNames[e.previous]+" → "+privacyNames[e.privacy]);
          line("Inaprubahang status",statusNames[e.status]);
          line("Inaprubahang update",e.update);
          line("Binago",e.fields.split(",").map(k=>({public_title:"Pamagat",public_summary:"Buod",public_updates:"Update",
            internal_remarks:"Pribadong tala",privacy_status:"Pagkapribado"})[k]).filter(Boolean).join(", "));
        }
        if (e.emergency!=null) line("Bago ang pagbabago",emergencyLabel(e.emergency));
        line("Para sa nag-ulat",e.message);
        line("Dahilan",e.reason);
        line("Pribadong aksyon",e.resolution);
        line("Pribadong tala",e.notes);
        line("Burador lamang",e.draft);
        list.append(li);
      }
      if (!list.children.length) list.append(node("li","Walang naitalang aktibidad."));
    };
    filter.onchange();
  }

  function workflow(c) {
    const box=node("div","","workflow");
    const index=STATUSES.findIndex(([k])=>k===c.status);
    const choices=[["","Pumili ng aksyon"]];
    if (index<0) return node("div","Hindi naitala ang dating status. Ipasuri muna ang tala.","workflow");
    if (index<3) {
      if(index===2) choices.push(["sinisiyasat","Bumalik sa Sinisiyasat"]);
      STATUSES.slice(index+1).forEach(([k,v],i)=>choices.push([k,i?"Laktawan patungong "+v:v]));
    }
    choices.push(["correction","Magdagdag ng pagwawasto sa tala"]);
    const select=selectField("workflow",choices,""), form=node("form","","review-form");
    form.hidden=true;
    box.append(makeField("Status ngayon · "+statusNames[c.status],select),form);
    if (c.reassessmentPending) box.prepend(node("strong","Suriin muli ang uri at antas sa Pagsusuri."));
    if (index===3) {
      const reopen=node("button","Muling Buksan ang Concern","primary");
      reopen.id="reopen";
      reopen.onclick=()=>open("reopen");
      box.prepend(reopen);
    }
    let current="";
    select.onchange=()=>open(select.value);
    function open(target) {
      if (dirtyFlow && !confirm("Alisin ang hindi pa nai-save na pagbabago?")) {
        select.value=current; return;
      }
      current=select.value=target==="reopen"?"":target;
      form.replaceChildren();
      form.hidden=!target;
      dirtyFlow=!!target;
      if (!target) return;
      const next=target==="reopen"?"sinisiyasat":target==="correction"?c.status:target;
      const diff=STATUSES.findIndex(([k])=>k===next)-index;
      const action=["reopen","correction"].includes(target)?target:diff<0?"return":diff>1?"skip":"advance";
      const finish=target==="tapos";
      const label=finish?"Kumpirmahin ang Pagresolba":action==="reopen"?"Kumpirmahin ang Muling Pagbukas":
        action==="correction"?"Idagdag ang pagwawasto":"Kumpirmahin ang pagbabago";
      form.append(node("h3",label),node("strong",c.ticket+" · "+c.title),node("p",statusNames[c.status]+" → "+statusNames[next]));
      const fields={};
      function area(id,title,required=false) {
        const input=node("textarea","");
        fields[id]=input;
        input.id=id; input.maxLength=2000; input.required=required;
        if (required) input.minLength=10;
        form.append(makeField(title,input));
      }
      if (action!=="advance") area("reason",action==="correction"?"Pagwawasto at dahilan (kailangan)":"Dahilan (kailangan)",true);
      if (finish) area("resolution","Aksyon na isinagawa (kailangan, pribado)",true);
      area("internalRemarks","Karagdagang tala para sa opisyal");
      if (action!=="correction") area("publicUpdate","Update para sa publiko (burador lamang)");
      form.append(node("small","Para ilathala, suriin at ilipat ang burador sa hiwalay na privacy review."));
      const cancel=node("button","Kanselahin"),submit=node("button",label,"primary");
      cancel.type="button"; submit.id="saveWorkflow";
      cancel.onclick=()=>{open("");select.focus();};
      form.append(cancel,submit);
      form.onsubmit=e=>{
        e.preventDefault();
        if (!confirm(label+" para sa "+c.ticket+"?")) return;
        const payload={action,status:next,confirmed:true};
        for (const [key,input] of Object.entries(fields)) payload[key]=input.value;
        saveManagement(c,payload,finish?"Matagumpay na naitala ang pagresolba.":action==="reopen"?"Muling binuksan ang concern.":
          action==="correction"?"Naitala ang pagwawasto.":"Matagumpay na na-update ang status.");
      };
      form.querySelector("textarea").focus();
    }
    return box;
  }

  function residentEditor(c) {
    const box=node("details","","privacy-editor resident-editor");
    box.open=!!$("residentMessage");
    const input=node("textarea","");
    input.id="residentMessage"; input.maxLength=800;
    input.oninput=()=>{dirtyResident=!!input.value;};
    const send=node("button","Ibahagi sa nag-ulat","primary");
    send.id="shareResident";
    send.onclick=()=>{
      if (confirm("Ibahagi ang nasuring mensahe sa may hawak ng pribadong code?"))
        saveManagement(c,{residentUpdate:input.value,confirmed:true},"Naibahagi ang update sa nag-ulat.");
    };
    box.append(node("summary","Update para sa nag-ulat"),
      node("p","Makikita ito ng sinumang may wastong ticket at pribadong code, kahit limitado ang ulat. Huwag isama ang pangalan, address, paratang o pribadong tala."),
      makeField("Mensahe para sa nag-ulat (hanggang 800 karakter)",input),send);
    const withdrawn=new Set(c.activity.filter(e=>e.withdrawn).map(e=>e.withdrawn));
    for (const e of c.activity.filter(e=>e.message && !withdrawn.has(e.messageId))) {
      const undo=node("button","Bawiin ang mensahe #"+e.messageId);
      undo.onclick=()=>{
        if (confirm("Bawiin ang mensaheng ito sa pribadong progreso?"))
          saveManagement(c,{withdrawUpdate:e.messageId,confirmed:true},"Binawi ang mensahe.");
      };
      box.append(node("small",formatDate(e.at)),node("p",e.message),undo);
    }
    return box;
  }

  async function saveManagement(c,updates,message) {
    if (saving) return;
    if (updates.action==="reopen" && dirtyReview) {
      $("editError").textContent="Tapusin o kanselahin muna ang pagsusuri bago muling buksan.";
      return;
    }
    saving=true;
    $("detailBody").inert=true;
    $("editMessage").textContent=$("editError").textContent="";
    try {
      const path="/concerns/"+encodeURIComponent(c.ticket);
      const saved=await api("PATCH","/api"+path,{version:c.version,...updates});
      await loadDashboard();
      const fresh=await api("GET","/api/admin"+path);
      if (fresh.version!==saved.version) throw {code:"stale_review"};
      Object.assign(c,fresh);
      if (updates.residentUpdate || updates.withdrawUpdate) {
        const draft=updates.withdrawUpdate ? $("residentMessage").value : "";
        $("manage").querySelector(".resident-editor").replaceWith(residentEditor(c));
        $("residentMessage").value=draft;
        dirtyResident=!!draft;
      } else if (updates.status) {
        dirtyFlow=false;
        $("manage").querySelector(".workflow").replaceWith(workflow(c));
      } else {
        dirtyPrivacy=false;
        $("privacyLabel").textContent=privacyNames[c.privacyStatus];
        $("milestone").checked=false;
      }
      meta(c); renderInfo(c); renderHistory(c);
      if (!dirtyReview) renderAssessment(c);
      $("editMessage").textContent=message;
      $("detailBody").scrollTop=0;
      $("tab-manage").focus();
    } catch(e) {
      if (e.status===401) return location.replace("/?admin-login=1");
      $("editError").textContent=({
        stale_review:"May mas bagong pagbabago sa concern na ito. Kopyahin ang tala at buksan muli ang detalye.",
        reason_required:"Magbigay ng malinaw na dahilan na may dalawang salita at sampung titik man lang.",
        resolution_required:"Ilarawan ang aktuwal na aksyon sa dalawang salita at sampung titik man lang.",
        unsafe_public_content:"Alisin ang personal o sensitibong detalye sa pampublikong teksto.",
        publication_fields_required:"Kailangan ang public-safe na pamagat at buod bago aprubahan.",
        invalid_message:"Suriin ang mensahe. Gumamit ng 5 hanggang 800 karakter at alisin ang sensitibong detalye.",
        no_change:"Walang pagbabago sa tala."
      })[e.code] || "Hindi makumpirma ang pag-save. Suriin muli ang tala.";
    } finally { saving=false; $("detailBody").inert=false; }
  }

  const kb=$("kb"), kbUrl="/api/admin/knowledge";
  const kbLabels={title:"Pamagat",category:"Kategorya",question:"Pangunahing tanong",alternatives:"Ibang tanong (bawat linya)",
    keywords:"Mga susing salita",answer:"Sagot para sa publiko",office:"Tanggapan",source:"Pampublikong sanggunian at petsa o edisyon",due:"Petsa ng muling pagsusuri"};
  const kbStates={draft:"Draft",verified:"Beripikado",published:"Nailathala",withdrawn:"Binawi",archived:"Archived"};
  const kbActions={save:"I-save bilang draft",verify:"Beripikahin",publish:"Ilathala",unpublish:"Bawiin",archive:"I-archive"};
  let catalogKB,article,kbDirty=false,kbBusy=false;
  const canLeaveKB=()=>!kbBusy&&(!kbDirty||confirm("Alisin ang hindi pa nai-save na pagbabago?"));
  function kbClose(){ if(canLeaveKB()){kbDirty=false;kb.close();} }
  $("kbClose").onclick=kbClose;
  kb.oncancel=e=>{e.preventDefault();kbClose();};
  window.addEventListener("beforeunload",e=>{if(kbDirty||kbBusy){e.preventDefault();e.returnValue="";}});
  function kbStatus(a){return a.excluded?"Labas sa saklaw":a.needsReview?"Kailangang suriin":kbStates[a.state];}
  function showArticles(){
    const rows=$("kbRows"),counts=$("kbCounts"),all=catalogKB.items;
    counts.replaceChildren();rows.replaceChildren();
    for (const [key,name] of [["","Kabuuang artikulo"],["published","Nailathala"],["draft","Draft"],["due","Kailangang suriin"],["archived","Archived"]]){
      const card=node("div",name);
      card.prepend(node("strong",all.filter(a=>!key||(key==="due"?a.needsReview:a.state===key&&!a.needsReview&&!a.excluded)).length));
      counts.append(card);
    }
    const match=$("kbSearch").value.trim().toLowerCase(),category=$("kbCategory").value,state=$("kbState").value,check=$("kbCheck").value;
    for(const a of all){
      if(a.excluded&&state==="published")continue;
      if(category&&category!==a.category||state&&(state!==a.state||state==="published"&&a.needsReview)||check&&check!==(a.needsReview?"review":a.verifiedAt?"verified":"pending")) continue;
      if(![a.title,a.question,a.keywords,a.alternatives].join(" ").toLowerCase().includes(match)) continue;
      const item=node("article","","bar"),info=node("div","");
      info.append(node("h3",a.title),node("small",a.category+" · "+kbStatus(a)+" · v"+a.revision));
      const open=node("button","Suriin / I-edit");
      open.onclick=()=>kbTask(async()=>editArticle((await api("GET",kbUrl+"?id="+a.id)).history));
      item.append(info,open);rows.append(item);
    }
    if(!rows.childElementCount) rows.append(node("p","Walang tugmang artikulo. Magdagdag ng draft mula sa isang kategorya."));
  }
  async function kbTask(fn){
    if(kbBusy)return;
    kbBusy=true;$("kbBody").inert=true;$("kbMsg").textContent="Sandali…";
    try{await fn();$("kbMsg").textContent="";}
    catch(e){
      if(e.status===401)return location.replace("/?admin-login=1");
      $("kbMsg").textContent=({stale:"May mas bagong rebisyon. Kopyahin ang draft at buksan muli ang artikulo.",
        outside_scope:"Para lamang sa pag-uulat at pagsubaybay ng concern ang mga artikulo.",
        review_required:"Kumpletuhin ang tanong, sagot, tiyak na sanggunian at petsa ng pagsusuri sa hinaharap.",
        unsafe_content:"Suriin ang haba at alisin ang pribadong detalye o sensitibong tagubilin."})[e.code]||"Hindi makumpleto. Suriin ang mga field at subukan muli.";
    } finally {kbBusy=false;$("kbBody").inert=false;}
  }
  function listKB(){
    if(!canLeaveKB())return;
    kbTask(async()=>{
      catalogKB=await api("GET",kbUrl);
      if(!$("kbCategory").options.length){
        options($("kbCategory"),[["","Lahat"],...catalogKB.categories.map(v=>[v,v])]);
        options($("kbState"),[["","Lahat"],...Object.entries(kbStates)]);
      }
      kbDirty=false;$("kbEdit").hidden=true;$("kbList").hidden=false;showArticles();
      $("kbBody").scrollTop=0;
    });
  }
  $("kbOpen").onclick=()=>{setMenu(false);kb.showModal();listKB();};
  $("kbReload").onclick=$("kbBack").onclick=listKB;
  for(const id of ["kbCategory","kbCheck","kbState","kbSearch"])$(id).oninput=showArticles;
  $("kbNew").onclick=()=>editArticle([]);
  const kbValues=()=>Object.fromEntries(new FormData($("kbForm")));
  const kbText=a=>Object.keys(kbLabels).filter(k=>a[k]).map(k=>kbLabels[k]+"\n"+a[k]).join("\n\n");
  function editArticle(history){
    article=history[0]||{id:0,revision:0,state:"draft",category:$("kbCategory").value||catalogKB.categories[0]};
    kbDirty=false;$("kbList").hidden=true;$("kbEdit").hidden=false;
    $("kbVersion").textContent=kbStatus(article)+" · v"+article.revision;
    const editor=$("kbForm"),buttons=$("kbActions"),past=$("kbHistory");
    editor.replaceChildren();buttons.replaceChildren();past.replaceChildren();$("kbPreview").hidden=true;
    for(const [k,name] of Object.entries(kbLabels)){
      const field=node(k==="category"?"select":["answer","alternatives","requirements","source"].includes(k)?"textarea":"input","");
      field.id="kb-"+k;field.name=k;
      if(k==="category")options(field,catalogKB.categories.map(v=>[v,v]));
      else if(k==="due")field.type="date";
      else field.maxLength=catalogKB.limits[k];
      field.value=article[k]||"";
      const label=makeField(name,field);
      if(["answer","requirements","question"].includes(k))label.className="wide";
      editor.append(label);
    }
    function template(){
      const category=$("kb-category").value;
      $("kb-title").value=category;
      $("kb-question").value="Ano ang dapat malaman tungkol sa "+category+"?";
    }
    if(!article.id){
      template();
      $("kb-category").onchange=()=>{
        if(catalogKB.categories.includes($("kb-title").value)&&$("kb-question").value.endsWith($("kb-title").value+"?"))template();
      };
    }
    editor.onsubmit=e=>e.preventDefault();
    editor.oninput=()=>{kbDirty=true;$("kbPreview").hidden=true;};
    const preview=node("button","Silipin");
    preview.onclick=()=>{$("kbPreview").textContent=kbText(kbValues());$("kbPreview").hidden=false;$("kbPreview").scrollIntoView({block:"nearest"});};
    buttons.append(preview);
    const allowed={draft:["verify","archive"],verified:["publish","archive"],published:["unpublish","archive"],withdrawn:["verify","archive"],archived:[]};
    if(article.excluded){
      editor.replaceChildren(node("p","Napanatili ang tala para sa kasaysayan. Hindi ito ginagamit sa Tulong AI.","wide"));
      preview.hidden=true;
    }
    const actions=article.excluded?allowed[article.state].filter(k=>["archive","unpublish"].includes(k)):["save",...(article.id?allowed[article.state]:[])];
    for(const action of actions){
      const b=node("button",kbActions[action],action==="save"?"primary":"");
      b.id="kb-"+action;
      b.onclick=()=>{
        if(action!=="save"&&kbDirty){$("kbMsg").textContent="I-save muna ang mga pagbabago.";return;}
        if(action==="verify"&&!confirm("Nasuri mo ba ang bawat detalye at pampublikong sanggunian?"))return;
        if(action!=="verify"&&(action!=="save"||article.state==="published")&&!confirm(kbActions[action]+"? Ang pag-save ng pagbabago ay mag-aalis ng publikasyon."))return;
        kbTask(async()=>{
          const data={id:article.id,revision:article.revision,action,confirmed:true};
          if(action==="save")data.content=kbValues();
          editArticle((await api("POST",kbUrl,data)).history);
        });
      };
      buttons.append(b);
    }
    for(const h of history){
      const details=node("details","");
      details.append(node("summary","v"+h.revision+" · "+kbActions[h.action]+" · "+h.actor+" · "+formatDate(h.updated)),node("pre",kbText(h)));
      past.append(details);
    }
    $("kbBody").scrollTop=0;
  }

  $("logoutBtn").addEventListener("click", async function () {
    $("logoutBtn").disabled = true;
    $("dashboardError").textContent = "";
    try {
      await api("POST", "/api/logout", {});
      window.location.href = "/";
    } catch (error) {
      $("dashboardError").textContent = "Hindi nakapag-logout. Subukan muli.";
      $("logoutBtn").disabled = false;
    }
  });

  loadDashboard();
})();
