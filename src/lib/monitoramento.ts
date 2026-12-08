// Regras do Monitoramento: transforma envios e cobranças em "o que o usuário precisa fazer".

export type Grupo = 'falhou' | 'certo' | 'aguardando' | 'resolvido'
export type Canal = 'whatsapp' | 'email'

export interface Cobranca {
  lancamento_id: number
  vencimento: string | null
  valor: number | null
  forma_pgt: string | null
  status_pagamento: string | null
  cliente: string | null
  situacao_monitoramento: string
}

export interface Envio {
  id: number
  lancamento_id: number
  data_envio: string
  status_envio: string
  canal_envio: string | null
  origem: string | null
  observacao: string | null
  tentativas: number | null
  codigo_http: number | null
  erro_detalhe: string | null
}

export interface Item {
  cobranca: Cobranca
  grupo: Grupo
  /** Envio que explica a situação (falha pendente, último sucesso...). */
  destaque: Envio | null
  /** Todos os envios da cobrança, do mais novo ao mais antigo. */
  historico: Envio[]
  /** Frase curta explicando o que aconteceu. */
  resumo: string
}

export interface Periodo {
  mes: string // yyyy-MM
  dia: string // yyyy-MM-dd ou ''
}

const SUCESSO = ['enviado', 'enviado_api', 'entregue']

export const deuCerto = (envio: Envio) => SUCESSO.includes(envio.status_envio)
export const falhou = (envio: Envio) => envio.status_envio === 'erro'

export function canaisDe(texto: string | null): Canal[] {
  const t = (texto || '').toLowerCase()
  const canais: Canal[] = []
  if (t.includes('whats')) canais.push('whatsapp')
  if (/e-?mail/.test(t)) canais.push('email')
  return canais
}

export const nomeCanal = (texto: string | null) =>
  canaisDe(texto).map((c) => (c === 'whatsapp' ? 'WhatsApp' : 'E-mail')).join(' e ') || texto || 'Envio'

const partesSP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' })

export function dataLocal(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return partesSP.format(date)
}

export function diaMes(value: string | null) {
  const [, m, d] = dataLocal(value).split('-')
  return d ? `${d}/${m}` : '—'
}

export const noPeriodo = (data: string, { mes, dia }: Periodo) => (dia ? data === dia : data.startsWith(mes))

const maisNovo = (a: Envio, b: Envio) => b.data_envio.localeCompare(a.data_envio) || b.id - a.id

/** Uma falha está resolvida quando um envio posterior cobriu os mesmos canais. */
function reenviadoDepois(falha: Envio, historico: Envio[]) {
  const depois = historico.filter((e) => deuCerto(e) && maisNovo(e, falha) < 0)
  const cobertos = new Set(depois.flatMap((e) => canaisDe(e.canal_envio)))
  const necessarios = canaisDe(falha.canal_envio)
  return necessarios.length ? necessarios.every((c) => cobertos.has(c)) : depois.length > 0
}

export function montarItens(cobrancas: Cobranca[], envios: Envio[], periodo: Periodo): Item[] {
  const porCobranca = new Map<number, Envio[]>()
  for (const envio of envios) {
    const lista = porCobranca.get(envio.lancamento_id)
    if (lista) lista.push(envio)
    else porCobranca.set(envio.lancamento_id, [envio])
  }

  const itens: Item[] = []
  for (const cobranca of cobrancas) {
    const historico = (porCobranca.get(cobranca.lancamento_id) || []).sort(maisNovo)
    const encerrada = cobranca.status_pagamento === 'pago' || cobranca.status_pagamento === 'cancelado'

    if (!historico.length) {
      if (encerrada || !noPeriodo(cobranca.vencimento || '', periodo)) continue
      const resumo =
        cobranca.situacao_monitoramento === 'nao_automatico' ? 'Cobrança manual: ainda não foi enviada'
          : cobranca.situacao_monitoramento === 'pendente_envio' ? 'Chegou o vencimento e não há envio registrado'
            : 'Agendado: ainda não chegou a hora de enviar'
      itens.push({ cobranca, grupo: 'aguardando', destaque: null, historico, resumo })
      continue
    }

    const doPeriodo = historico.filter((e) => noPeriodo(dataLocal(e.data_envio), periodo))
    if (!doPeriodo.length) continue

    const falhas = doPeriodo.filter(falhou)
    const pendente = encerrada ? undefined : falhas.find((f) => !reenviadoDepois(f, historico))
    const sucesso = doPeriodo.find(deuCerto)

    if (pendente) {
      const outro = historico.find((e) => deuCerto(e) && dataLocal(e.data_envio) === dataLocal(pendente.data_envio))
      const aviso = outro ? ` (o ${nomeCanal(outro.canal_envio)} foi)` : ''
      itens.push({ cobranca, grupo: 'falhou', destaque: pendente, historico, resumo: `${nomeCanal(pendente.canal_envio)} não foi enviado em ${diaMes(pendente.data_envio)}${aviso}` })
    } else if (sucesso) {
      const antes = falhas.length ? ' · houve falha, já resolvida' : ''
      itens.push({ cobranca, grupo: 'certo', destaque: sucesso, historico, resumo: `${nomeCanal(sucesso.canal_envio)} enviado em ${diaMes(sucesso.data_envio)}${antes}` })
    } else if (falhas.length) {
      const motivo = cobranca.status_pagamento === 'pago' ? 'o cliente já pagou'
        : cobranca.status_pagamento === 'cancelado' ? 'a cobrança foi cancelada'
          : 'foi reenviado depois'
      itens.push({ cobranca, grupo: 'resolvido', destaque: falhas[0], historico, resumo: `Falhou em ${diaMes(falhas[0].data_envio)}, mas ${motivo}` })
    } else {
      itens.push({ cobranca, grupo: 'aguardando', destaque: doPeriodo[0], historico, resumo: 'Envio ainda sem confirmação' })
    }
  }

  // Quem precisa de atenção primeiro: o evento mais recente no topo; aguardando por vencimento.
  return itens.sort((a, b) =>
    a.destaque && b.destaque
      ? maisNovo(a.destaque, b.destaque)
      : (a.cobranca.vencimento || '').localeCompare(b.cobranca.vencimento || ''),
  )
}

export interface Linha {
  chave: string
  item: Item
  /** Dia do envio; para o que ainda não foi enviado, o vencimento. */
  dia: string
  /** "WhatsApp", "E-mail" ou "WhatsApp e E-mail". */
  canal: string
  descricao: string
}

const unicos = (textos: (string | null)[]) => [...new Set(textos.filter(Boolean))].join(' · ')
const juntarCanais = (envios: Envio[]) => nomeCanal(envios.map((e) => e.canal_envio || '').join(' '))

/** Abre cada cobrança em linhas por dia: quem recebeu em mais de um dia aparece em todos eles. */
export function linhasPorDia(itens: Item[], periodo: Periodo): Linha[] {
  const linhas = itens.flatMap((item): Linha[] => {
    const { cobranca, grupo, destaque, historico, resumo } = item
    const id = cobranca.lancamento_id

    if (grupo === 'aguardando') {
      return [{ chave: `${id}`, item, dia: cobranca.vencimento || '', canal: '', descricao: resumo }]
    }

    if (grupo === 'certo') {
      const enviados = historico.filter((e) => deuCerto(e) && noPeriodo(dataLocal(e.data_envio), periodo))
      const dias = [...new Set(enviados.map((e) => dataLocal(e.data_envio)))]
      return dias.map((dia) => {
        const doDia = enviados.filter((e) => dataLocal(e.data_envio) === dia)
        const falhaAntes = historico.find((e) => falhou(e) && dataLocal(e.data_envio) <= dia)
        const descricao = unicos([
          ...doDia.map((e) => e.observacao),
          doDia.some((e) => e.origem === 'manual') ? 'envio manual' : null,
          falhaAntes ? `tinha falhado em ${diaMes(falhaAntes.data_envio)}, já resolvido` : null,
        ])
        return { chave: `${id}-${dia}`, item, dia, canal: juntarCanais(doDia), descricao }
      })
    }

    if (!destaque) return []
    const dia = dataLocal(destaque.data_envio)
    const foi = historico.filter((e) => deuCerto(e) && dataLocal(e.data_envio) === dia)
    const descricao = grupo === 'falhou'
      ? unicos([destaque.erro_detalhe || destaque.observacao, foi.length ? `o ${juntarCanais(foi)} foi enviado` : null])
      : resumo
    return [{ chave: `${id}-${dia}`, item, dia, canal: nomeCanal(destaque.canal_envio), descricao }]
  })

  // Envios: dia mais recente primeiro. Aguardando: vencimento mais próximo primeiro.
  const sentido = itens[0]?.grupo === 'aguardando' ? -1 : 1
  return linhas.sort((a, b) => sentido * b.dia.localeCompare(a.dia)
    || (a.item.cobranca.cliente || '').localeCompare(b.item.cobranca.cliente || '', 'pt-BR'))
}
