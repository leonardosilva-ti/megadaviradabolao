/**
 * Simulador local do backend (Google Apps Script) para o modo demonstração.
 * Reproduz as mesmas ações e o mesmo formato de resposta do code.gs,
 * gravando tudo no localStorage do navegador.
 */
import { COTA, DEMO, EDICAO } from "./config.js";
import { local, onlyDigits, pad2, semDDI } from "./utils.js";

const KEYS = {
  participantes: "megadavirada_participantes",
  jogos: "megadavirada_jogos",
  bolao: "megadavirada_bolao",
  config: "megadavirada_config",
  pagamentos: "megadavirada_pagamentos",
};

const now = () => new Date().toISOString();
const uid = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const formatar = (nums) => [...nums].map(Number).sort((a, b) => a - b).map(pad2).join(", ");

function seed() {
  if (!local.get(KEYS.pagamentos)) {
    // Exemplo de pagamento em partes: Mariana já pagou uma parte da cota.
    local.set(KEYS.pagamentos, [
      { id: "pg-demo-1", participantId: "p-demo-2", valor: 20, data: now(), tipo: "Parcial", obs: "1ª parte via PIX" },
    ]);
  }
  if (!local.get(KEYS.config)) {
    local.set(KEYS.config, {
      pixKey: DEMO.pix.chave, pixTipo: DEMO.pix.tipo, pixNome: DEMO.pix.titular, pixBanco: DEMO.pix.banco,
      notificationEmail: "", valorTotal: COTA.total.toFixed(2), StatusBolao: "Aberto", RegistroLoteria: "false",
    });
  }
  if (!local.get(KEYS.participantes)) {
    local.set(KEYS.participantes, [
      { id: "p-demo-1", name: "Carlos Eduardo Silva", phone: "11987654321", birthdate: "15/05/1985", paymentStatus: "Pago", createdAt: now() },
      { id: "p-demo-2", name: "Mariana Souza", phone: "21998765432", birthdate: "20/11/1992", paymentStatus: "Pendente", createdAt: now() },
    ]);
  }
  if (!local.get(KEYS.jogos)) {
    const j = (participantId, gameNumber, dezenas) => ({ id: uid("j"), participantId, gameNumber, dezenas });
    local.set(KEYS.jogos, [
      j("p-demo-1", 1, "04, 12, 23, 35, 44, 58"), j("p-demo-1", 2, "07, 14, 28, 31, 49, 52"),
      j("p-demo-1", 3, "01, 19, 25, 38, 42, 60"), j("p-demo-1", 4, "09, 13, 27, 34, 46, 53"),
      j("p-demo-1", 5, "03, 11, 22, 39, 47, 57"),
      j("p-demo-2", 1, "02, 16, 24, 37, 45, 59"), j("p-demo-2", 2, "05, 10, 21, 33, 48, 56"),
      j("p-demo-2", 3, "06, 17, 26, 32, 41, 55"), j("p-demo-2", 4, "08, 15, 29, 36, 43, 54"),
      j("p-demo-2", 5, "10, 18, 20, 30, 40, 50"),
    ]);
  }
  if (!local.get(KEYS.bolao)) {
    local.set(KEYS.bolao, [
      { id: "b-demo-1", qtdDezenas: 8, dezenas: "05, 10, 18, 26, 33, 42, 51, 60", tipo: "Oficial do Bolão", data: now() },
      { id: "b-demo-2", qtdDezenas: 7, dezenas: "03, 14, 22, 38, 45, 50, 58", tipo: "Oficial do Bolão", data: now() },
    ]);
  }
}

const db = {
  get: (key) => { seed(); return local.get(KEYS[key]) ?? []; },
  set: (key, value) => local.set(KEYS[key], value),
};

const isPago = (p) => String(p?.paymentStatus ?? "").toLowerCase() === "pago";
const money = (v) => Math.round(Number(String(v ?? "").replace(",", ".")) * 100) / 100 || 0;
const cota = () => money(db.get("config").valorTotal) || COTA.total;
const pagamentosDe = (id) => db.get("pagamentos").filter((x) => x.participantId === id)
  .map(({ id: pid, valor, data, tipo, obs }) => ({ id: pid, valor, data, tipo, obs }));
const somaDe = (id) => money(pagamentosDe(id).reduce((t, x) => t + x.valor, 0));

/** Mesmo cálculo do code.gs: "Pago" sem lançamentos conta como cota inteira paga. */
function resumo(p) {
  const soma = somaDe(p.id);
  const pago = isPago(p);
  return { valorPago: pago && !pagamentosDe(p.id).length ? cota() : soma, valorPendente: pago ? 0 : money(Math.max(0, cota() - soma)) };
}

/** "Pago" registra o que falta como Quitação; "Pendente" remove as quitações (desfaz a baixa). */
function aplicarStatus(p, status) {
  let lista = db.get("pagamentos");
  if (status === "Pago") {
    const falta = money(cota() - somaDe(p.id));
    if (falta > 0) lista = [...lista, { id: uid("pg"), participantId: p.id, valor: falta, data: now(), tipo: "Quitação", obs: "Baixa pelo organizador" }];
  } else {
    lista = lista.filter((x) => !(x.participantId === p.id && x.tipo === "Quitação"));
  }
  db.set("pagamentos", lista);
  p.paymentStatus = status;
  if (status === "Pago") p.avisoPagamento = null;
}
// Passes do modo demonstração (no modo real eles são assinados com HMAC no code.gs)
const passe = (tipo, id, ms) => `demo.${tipo}.${id}.${Date.now() + ms}`;
function lerPasse(token, tipo) {
  const [demo, t, id, exp] = String(token ?? "").split(".");
  return demo === "demo" && t === tipo && Number(exp) > Date.now() ? { id } : null;
}
const autorizado = (data) => Boolean(lerPasse(data.token, "adm"));
const negado = { success: false, sessaoExpirada: true, error: "A sessão do painel expirou. Entre novamente." };
const ACOES_PARTICIPANTE = ["saveGames", "confirmPayment", "getDashboardData"];
const prazoEncerrado = () => Date.now() >= new Date(EDICAO.prazoAlteracao).getTime();
const fechado = () => prazoEncerrado() || db.get("config").StatusBolao === "Fechado";
const configAtual = () => ({ ...db.get("config"), StatusBolao: fechado() ? "Fechado" : "Aberto" });

function jogosDe(participantId) {
  return db.get("jogos")
    .filter((j) => j.participantId === participantId)
    .sort((a, b) => a.gameNumber - b.gameNumber)
    .map(({ id, gameNumber, dezenas }) => ({ id, gameNumber, dezenas }));
}

const actions = {
  login({ phone, birthdate }) {
    phone = onlyDigits(phone);
    birthdate = String(birthdate ?? "").trim();
    if (!phone || !birthdate) return { success: false, error: "Telefone e data de nascimento são obrigatórios." };
    const p = db.get("participantes").find((x) => onlyDigits(x.phone) === phone);
    if (!p) return { success: false, notFound: true, message: "Participante não encontrado com esse número de telefone." };
    if (p.birthdate !== birthdate) {
      return { success: false, error: "Data de nascimento incorreta para o telefone informado. Verifique se digitou o dia, mês e ano corretamente." };
    }
    const games = jogosDe(p.id);
    return { success: true, token: passe("part", p.id, 30 * 864e5), dashboard: actions.getDashboardData({ participantId: p.id }), user: { id: p.id, name: p.name, phone: p.phone, birthdate, paymentStatus: p.paymentStatus, hasGames: games.length >= 5, games } };
  },

  register({ name, phone, birthdate }) {
    name = String(name ?? "").trim();
    phone = onlyDigits(phone);
    birthdate = String(birthdate ?? "").trim();
    if (!name) return { success: false, error: "Nome é obrigatório." };
    if (!phone) return { success: false, error: "Telefone é obrigatório." };
    if (!birthdate) return { success: false, error: "Data de nascimento é obrigatória." };
    if (fechado()) return { success: false, error: "O bolão está fechado. Novos cadastros não são permitidos." };

    const lista = db.get("participantes");
    if (lista.some((p) => onlyDigits(p.phone) === phone)) {
      return { success: false, error: "Já existe um participante cadastrado com este telefone. Faça login." };
    }
    const user = { id: uid("p"), name, phone, birthdate, paymentStatus: "Pendente", createdAt: now() };
    db.set("participantes", [...lista, user]);
    return { success: true, token: passe("part", user.id, 30 * 864e5), dashboard: actions.getDashboardData({ participantId: user.id }), user: { id: user.id, name, phone, birthdate, paymentStatus: "Pendente" } };
  },

  saveGames({ participantId, games }) {
    if (!participantId) return { success: false, error: "ID do participante não informado." };
    if (!Array.isArray(games) || games.length !== 5) return { success: false, error: "É necessário enviar exatamente 5 jogos." };
    if (fechado()) return { success: false, error: "O bolão está fechado: não é mais possível alterar os jogos." };
    if (Date.now() >= new Date(EDICAO.prazoAlteracao).getTime()) return { success: false, error: "O prazo para escolher ou alterar os jogos já terminou." };
    if (!db.get("participantes").some((p) => p.id === participantId)) return { success: false, error: "Participante não encontrado." };
    for (const [i, g] of games.entries()) {
      const nums = (g ?? []).map(Number);
      if (nums.length !== 6) return { success: false, error: `O Jogo ${i + 1} deve conter exatamente 6 dezenas.` };
      if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > 60)) return { success: false, error: `O Jogo ${i + 1} tem número inválido (1–60).` };
      if (new Set(nums).size !== 6) return { success: false, error: `O Jogo ${i + 1} contém números repetidos.` };
    }
    const formatados = games.map(formatar);
    for (let i = 0; i < formatados.length; i++) {
      const j = formatados.indexOf(formatados[i], i + 1);
      if (j !== -1) return { success: false, error: `O Jogo ${i + 1} e o Jogo ${j + 1} são idênticos.` };
    }
    if (isPago(db.get("participantes").find((p) => p.id === participantId)) && jogosDe(participantId).length >= 5) {
      return { success: false, jogosBloqueados: true, error: "Seu pagamento já foi confirmado: os jogos não podem mais ser alterados." };
    }
    const outros = db.get("jogos").filter((j) => j.participantId !== participantId);
    db.set("jogos", [...outros, ...formatados.map((dezenas, i) => ({ id: uid("j"), participantId, gameNumber: i + 1, dezenas }))]);
    return { success: true, message: "Seus 5 jogos foram salvos com sucesso!", games: formatados, dashboard: actions.getDashboardData({ participantId }) };
  },

  confirmPayment({ participantId, valor: valorInformado }) {
    if (!participantId) return { success: false, error: "ID do participante não informado." };
    const lista = db.get("participantes");
    const p = lista.find((x) => x.id === participantId);
    if (fechado()) {
      return isPago(p)
        ? { success: true, message: "Seu pagamento já está confirmado!" }
        : { success: false, error: "O bolão está fechado. Não é mais possível confirmar pagamentos." };
    }
    if (!p) return { success: false, error: "Participante não encontrado." };
    const { valorPendente } = resumo(p);
    if (valorPendente <= 0) return { success: true, message: "Seu pagamento já está confirmado!" };

    // Mesmo comportamento do code.gs: avisos ainda não conferidos se somam
    const ja = p.avisoPagamento?.valor || 0;
    const disponivel = money(valorPendente - ja);
    if (disponivel <= 0) return { success: true, message: "Você já informou todo o valor que faltava. Aguarde a conferência do organizador.", avisoPagamento: p.avisoPagamento };
    const temValor = valorInformado !== undefined && valorInformado !== null && String(valorInformado).trim() !== "";
    const valor = temValor ? money(valorInformado) : disponivel;
    const brl = (v) => `R$ ${money(v).toFixed(2).replace(".", ",")}`;
    if (!(valor > 0)) return { success: false, error: "Informe um valor maior que zero." };
    if (valor > disponivel) {
      return { success: false, error: ja ? `Você já informou ${brl(ja)}. Falta informar no máximo ${brl(disponivel)}.` : `O valor é maior do que falta pagar (${brl(disponivel)}).` };
    }
    const total = money(ja + valor);
    p.avisoPagamento = { valor: total, data: now(), parcial: total < valorPendente };
    db.set("participantes", lista);
    return {
      success: true,
      message: p.avisoPagamento.parcial
        ? `Pagamento parcial de ${brl(valor)} informado. O organizador vai conferir.`
        : "Pagamento informado com sucesso. Aguardando conferência do organizador.",
      avisoPagamento: p.avisoPagamento,
    };
  },

  getDashboardData({ participantId }) {
    const p = db.get("participantes").find((x) => x.id === participantId);
    if (!p) return { success: false, error: "Participante não encontrado." };
    const { notificationEmail, ...config } = configAtual();
    return {
      success: true,
      user: {
        id: p.id, name: p.name, phone: p.phone, paymentStatus: p.paymentStatus || "Pendente",
        ...resumo(p), pagamentos: pagamentosDe(p.id).map(({ valor, data }) => ({ valor, data })),
        avisoPagamento: resumo(p).valorPendente > 0 ? p.avisoPagamento ?? null : null,
      },
      myGames: jogosDe(p.id),
      // Depois do fechamento, só os jogos de quem pagou (os que são registrados)
      otherGames: (() => {
        const pagos = new Set(db.get("participantes").filter(isPago).map((x) => x.id));
        return db.get("jogos")
          .filter((j) => j.participantId !== p.id && (!fechado() || pagos.has(j.participantId)))
          .map((j) => ({ dezenas: j.dezenas }));
      })(),
      bolaoGames: db.get("bolao").map(({ id, qtdDezenas, dezenas, tipo }) => ({ id, qtdDezenas, dezenas, tipo })),
      config,
    };
  },

  adminLogin(data) {
    return String(data.password ?? "").trim() === DEMO.adminSenha
      ? { success: true, message: "Acesso administrativo concedido.", token: passe("adm", "org", 8 * 3600e3) }
      : { success: false, error: "Senha de administrador incorreta." };
  },

  adminGetData(data) {
    if (!autorizado(data)) return negado;
    const jogos = db.get("jogos");
    const participants = db.get("participantes").map((p) => {
      const games = jogos.filter((j) => j.participantId === p.id).map((j) => ({ jogoNumero: j.gameNumber, dezenas: j.dezenas }));
      return { ...p, gamesCount: games.length, games, ...resumo(p), pagamentos: pagamentosDe(p.id) };
    });
    return { success: true, participants, bolaoGames: db.get("bolao"), config: configAtual() };
  },

  adminUpdatePayment(data) {
    if (!autorizado(data)) return negado;
    if (!["Pago", "Pendente"].includes(data.status)) return { success: false, error: "Status inválido. Use 'Pago' ou 'Pendente'." };
    const lista = db.get("participantes");
    const p = lista.find((x) => x.id === data.participantId);
    if (!p) return { success: false, error: "Participante não encontrado." };
    aplicarStatus(p, data.status);
    db.set("participantes", lista);
    return { success: true, message: `Status do participante alterado para '${data.status}'.`, pagamentos: pagamentosDe(p.id) };
  },

  adminDeleteParticipant(data) {
    if (!autorizado(data)) return negado;
    const lista = db.get("participantes");
    const p = lista.find((x) => x.id === data.participantId);
    if (!p) return { success: false, error: "Participante não encontrado." };
    const jogos = db.get("jogos");
    const resto = jogos.filter((j) => j.participantId !== p.id);
    const removidos = jogos.length - resto.length;
    db.set("participantes", lista.filter((x) => x.id !== p.id));
    db.set("jogos", resto);
    db.set("pagamentos", db.get("pagamentos").filter((x) => x.participantId !== p.id));
    return { success: true, message: `Participante ${p.name} excluído${removidos ? ` (com ${removidos} jogo(s)).` : "."}` };
  },

  adminUpdatePaymentBulk(data) {
    if (!autorizado(data)) return negado;
    if (!["Pago", "Pendente"].includes(data.status)) return { success: false, error: "Status inválido. Use 'Pago' ou 'Pendente'." };
    const ids = new Set(data.participantIds ?? []);
    if (!ids.size) return { success: false, error: "Nenhum participante selecionado." };
    const lista = db.get("participantes");
    const feitos = lista.filter((p) => ids.has(p.id)).map((p) => { aplicarStatus(p, data.status); return p.id; });
    db.set("participantes", lista);
    const pagamentos = Object.fromEntries(feitos.map((id) => [id, pagamentosDe(id)]));
    return { success: true, message: `Status de ${feitos.length} participante(s) alterado para '${data.status}'.`, participantIds: feitos, pagamentos };
  },

  adminAddPayment(data) {
    if (!autorizado(data)) return negado;
    const valor = money(data.valor);
    if (!data.participantId) return { success: false, error: "ID do participante não informado." };
    if (!(valor > 0)) return { success: false, error: "Informe um valor maior que zero." };
    const lista = db.get("participantes");
    const p = lista.find((x) => x.id === data.participantId);
    if (!p) return { success: false, error: "Participante não encontrado." };
    const r = resumo(p);
    if (data.requestId && pagamentosDe(p.id).some((x) => x.id === data.requestId)) {
      return { success: true, message: "Este pagamento já estava lançado.", paymentStatus: p.paymentStatus, ...r, pagamentos: pagamentosDe(p.id), avisoPagamento: null };
    }
    if (r.valorPendente <= 0) return { success: false, error: "A cota deste participante já está paga." };
    if (valor > r.valorPendente) return { success: false, error: `O valor é maior que o pendente (R$ ${r.valorPendente.toFixed(2).replace(".", ",")}).` };
    db.set("pagamentos", [...db.get("pagamentos"), { id: data.requestId || uid("pg"), participantId: p.id, valor, data: now(), tipo: "Parcial", obs: String(data.observacao ?? "").trim().slice(0, 200) }]);
    const quitou = somaDe(p.id) >= cota();
    if (quitou) p.paymentStatus = "Pago";
    p.avisoPagamento = null; // o organizador conferiu o aviso
    db.set("participantes", lista);
    return {
      success: true,
      message: quitou ? "Pagamento lançado. Cota quitada!" : `Pagamento de R$ ${valor.toFixed(2).replace(".", ",")} lançado.`,
      paymentStatus: p.paymentStatus || "Pendente", ...resumo(p), pagamentos: pagamentosDe(p.id), avisoPagamento: null,
    };
  },

  adminDeletePayment(data) {
    if (!autorizado(data)) return negado;
    const todos = db.get("pagamentos");
    const alvo = todos.find((x) => x.id === data.paymentId);
    if (!alvo) return { success: false, error: "Lançamento não encontrado." };
    db.set("pagamentos", todos.filter((x) => x.id !== alvo.id));
    const lista = db.get("participantes");
    const p = lista.find((x) => x.id === alvo.participantId) ?? { id: alvo.participantId, paymentStatus: "Pendente" };
    if (isPago(p) && somaDe(p.id) < cota()) { p.paymentStatus = "Pendente"; db.set("participantes", lista); }
    return { success: true, message: "Lançamento removido.", paymentStatus: p.paymentStatus, ...resumo(p), pagamentos: pagamentosDe(p.id) };
  },

  adminDeleteParticipants(data) {
    if (!autorizado(data)) return negado;
    const ids = new Set(data.participantIds ?? []);
    if (!ids.size) return { success: false, error: "Nenhum participante selecionado." };
    const lista = db.get("participantes");
    const feitos = lista.filter((p) => ids.has(p.id)).map((p) => p.id);
    db.set("participantes", lista.filter((p) => !ids.has(p.id)));
    db.set("jogos", db.get("jogos").filter((j) => !ids.has(j.participantId)));
    db.set("pagamentos", db.get("pagamentos").filter((x) => !ids.has(x.participantId)));
    return { success: true, message: `${feitos.length} participante(s) excluído(s).`, participantIds: feitos };
  },

  adminAddGame(data) {
    if (!autorizado(data)) return negado;
    const nums = (data.dezenas ?? []).map(Number);
    if (nums.length < 6 || nums.length > 9) return { success: false, error: `O jogo deve ter entre 6 e 9 dezenas (recebido: ${nums.length}).` };
    if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > 60)) return { success: false, error: "Dezena inválida (deve ser entre 1 e 60)." };
    if (new Set(nums).size !== nums.length) return { success: false, error: "Dezena repetida." };
    const game = { id: uid("b"), qtdDezenas: nums.length, dezenas: formatar(nums), tipo: "Oficial do Bolão", data: now() };
    db.set("bolao", [...db.get("bolao"), game]);
    return { success: true, message: `Jogo de ${nums.length} dezenas cadastrado com sucesso!`, game };
  },

  adminDeleteGame(data) {
    if (!autorizado(data)) return negado;
    const lista = db.get("bolao");
    const resto = lista.filter((g) => g.id !== data.gameId);
    if (resto.length === lista.length) return { success: false, error: "Jogo não encontrado." };
    db.set("bolao", resto);
    return { success: true, message: "Jogo excluído com sucesso." };
  },

  getConfig() {
    const c = db.get("config");
    return { success: true, whatsapp: c.whatsapp ?? "" };
  },

  adminSavePixConfig(data) {
    if (!autorizado(data)) return negado;
    const pixKey = String(data.pixKey ?? "").trim();
    if (!pixKey) return { success: false, error: "A chave PIX não pode ficar vazia." };
    const cfg = db.get("config");
    const temValor = data.valorTotal !== undefined && data.valorTotal !== null && String(data.valorTotal).trim() !== "";
    const w = onlyDigits(data.whatsapp ?? "");
    if (w && (w.length < 10 || w.length > 13)) return { success: false, error: "WhatsApp inválido. Informe o número com DDD, ex.: (11) 98765-4321." };
    if (temValor && !(money(data.valorTotal) >= 30)) return { success: false, error: "O valor da cota deve ser de pelo menos R$ 30,00 (5 jogos de R$ 6,00)." };
    Object.assign(cfg, {
      pixKey,
      pixTipo: String(data.pixTipo ?? "").trim() || cfg.pixTipo,
      pixNome: String(data.pixNome ?? "").trim() || cfg.pixNome,
      pixBanco: String(data.pixBanco ?? "").trim().slice(0, 80),
      ...(data.whatsapp !== undefined ? { whatsapp: semDDI(data.whatsapp) } : {}),
      notificationEmail: String(data.notificationEmail ?? "").trim(),
      ...(temValor ? { valorTotal: money(data.valorTotal).toFixed(2) } : {}),
    });
    db.set("config", cfg);
    if (temValor) { // cota reduzida: quem já pagou o suficiente vira "Pago"
      const lista = db.get("participantes");
      lista.filter((p) => !isPago(p) && somaDe(p.id) >= cota()).forEach((p) => aplicarStatus(p, "Pago"));
      db.set("participantes", lista);
    }
    return { success: true, message: "Configurações salvas com sucesso!", config: cfg };
  },

  adminCloseBolao(data) { return setStatus(data, { StatusBolao: "Fechado" }, "Bolão fechado com sucesso. Novos cadastros e confirmações de pagamento estão bloqueados."); },
  adminOpenBolao(data) {
    if (prazoEncerrado()) {
      if (autorizado(data) && String(db.get("config").RegistroLoteria) !== "true") return { success: false, error: "O prazo do bolão já terminou. Para reabrir, altere prazoAlteracao em js/config.js." };
      return setStatus(data, { StatusBolao: "Fechado", RegistroLoteria: "false" }, "Registro na loteria desfeito. O bolão continua fechado porque o prazo terminou.");
    }
    return setStatus(data, { StatusBolao: "Aberto", RegistroLoteria: "false" }, "Bolão reaberto! Cadastros e confirmações de pagamento liberados.");
  },
  adminConfirmLottery(data) { return setStatus(data, { StatusBolao: "Fechado", RegistroLoteria: "true" }, "Registro na loteria confirmado! Bolão fechado. Todos verão a notificação."); },

  adminExportAllJSON(data) {
    if (!autorizado(data)) return negado;
    const parts = new Map(db.get("participantes").map((p) => [p.id, p]));
    const games = db.get("jogos").map((j) => {
      const p = parts.get(j.participantId);
      return { participantName: p?.name ?? "Desconhecido", paymentStatus: p?.paymentStatus ?? "Pendente", gameNumber: j.gameNumber, dezenas: j.dezenas };
    });
    return { success: true, games, total: games.length };
  },
};

function setStatus(data, patch, message) {
  if (!autorizado(data)) return negado;
  db.set("config", { ...db.get("config"), ...patch });
  return { success: true, message, ...patch };
}

export async function mockRequest(action, payload) {
  await new Promise((r) => setTimeout(r, 250)); // simula a latência da rede
  const handler = actions[action];
  if (!handler) return { success: false, error: `Ação não reconhecida: ${action}` };
  if (ACOES_PARTICIPANTE.includes(action)) {
    // Mesmo comportamento do code.gs: o ID vem do passe
    const sessao = lerPasse(payload.token, "part");
    if (!sessao) return { success: false, sessaoExpirada: true, error: "Sua sessão expirou. Entre novamente com seu celular e data de nascimento." };
    payload = { ...payload, participantId: sessao.id };
  }
  return handler(payload);
}
