import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Loader2,
  Mail,
  MessageCircle,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { formatCurrency, formatDate } from '../lib/utils'
import {
  canaisDe,
  dataLocal,
  deuCerto,
  falhou,
  linhasPorDia,
  montarItens,
  nomeCanal,
  noPeriodo,
  type Cobranca,
  type Envio,
  type Grupo,
  type Linha,
} from '../lib/monitoramento'

interface FalhaFluxo {
  id: number
  iniciado_em: string
  texto: string
}

type Aba = 'falhou' | 'certo' | 'aguardando'

const REMOTE_PAGE_SIZE = 1000
const PAGE_SIZE = 25

const abas: { id: Aba; titulo: string; legenda: string; icon: typeof Check; cor: string; ativo: string }[] = [
  { id: 'falhou', titulo: 'Deu erro', legenda: 'Precisa da sua ação', icon: X, cor: 'bg-red-600 text-white', ativo: 'border-red-600 ring-1 ring-red-600' },
  { id: 'certo', titulo: 'Deu certo', legenda: 'Cliente foi avisado', icon: Check, cor: 'bg-emerald-600 text-white', ativo: 'border-emerald-600 ring-1 ring-emerald-600' },
  { id: 'aguardando', titulo: 'Aguardando', legenda: 'Ainda sem envio', icon: Clock3, cor: 'bg-amber-100 text-amber-800', ativo: 'border-amber-500 ring-1 ring-amber-500' },
]

const visual: Record<Grupo, { icon: typeof Check; cor: string; texto: string; rotulo: string }> = {
  falhou: { icon: X, cor: 'bg-red-600 text-white', texto: 'text-red-700', rotulo: 'Erro' },
  certo: { icon: Check, cor: 'bg-emerald-600 text-white', texto: 'text-emerald-700', rotulo: 'Certo' },
  aguardando: { icon: Clock3, cor: 'bg-amber-100 text-amber-800', texto: 'text-amber-800', rotulo: 'Aguardando' },
  resolvido: { icon: Check, cor: 'bg-gray-200 text-gray-600', texto: 'text-gray-600', rotulo: 'Resolvido' },
}

const foco = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2'

const dataHora = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' })
const nomeMes = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' })
const soMes = new Intl.DateTimeFormat('pt-BR', { month: 'long' })
const letraSemana = new Intl.DateTimeFormat('pt-BR', { weekday: 'narrow' })

function somarMes(mes: string, delta: number) {
  const [ano, numero] = mes.split('-').map(Number)
  const data = new Date(ano, numero - 1 + delta, 1)
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}`
}

async function buscarTudo<T>(consulta: (de: number, ate: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const resultado: T[] = []
  for (let de = 0; ; de += REMOTE_PAGE_SIZE) {
    const { data, error } = await consulta(de, de + REMOTE_PAGE_SIZE - 1)
    if (error) throw new Error(error.message)
    const lote = (data || []) as T[]
    resultado.push(...lote)
    if (lote.length < REMOTE_PAGE_SIZE) return resultado
  }
}

function lerFalha(log: { id: number; iniciado_em: string; detalhes: unknown }): FalhaFluxo {
  let detalhes = log.detalhes
  if (typeof detalhes === 'string') {
    try { detalhes = JSON.parse(detalhes) } catch { detalhes = {} }
  }
  const info = (detalhes && typeof detalhes === 'object' ? detalhes : {}) as Record<string, string>
  const execucao = info.execucao_id ? ` · Execução ${info.execucao_id}` : ''
  return { id: log.id, iniciado_em: log.iniciado_em, texto: `${info.no || 'Fluxo'}: ${info.mensagem || 'Erro sem descrição'}${execucao}` }
}

export default function Monitoramento() {
  const hoje = dataLocal(new Date().toISOString())
  const [cobrancas, setCobrancas] = useState<Cobranca[]>([])
  const [envios, setEnvios] = useState<Envio[]>([])
  const [falhasFluxo, setFalhasFluxo] = useState<FalhaFluxo[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [aba, setAba] = useState<Aba>('falhou')
  const [mes, setMes] = useState(hoje.slice(0, 7))
  const [dia, setDia] = useState('')
  const [busca, setBusca] = useState('')
  const [aberto, setAberto] = useState<string | null>(null)
  const [limite, setLimite] = useState(PAGE_SIZE)

  const load = useCallback(async () => {
    setLoading(true)
    setErro(null)
    try {
      const [lancamentos, eventos, logs] = await Promise.all([
        buscarTudo<Cobranca>((de, ate) => supabase.from('monitoramento_cobrancas').select('*')
          .order('lancamento_id', { ascending: false }).range(de, ate)),
        buscarTudo<Envio>((de, ate) => supabase.from('envios_lancamentos')
          .select('id,lancamento_id,data_envio,status_envio,canal_envio,origem,observacao,tentativas,codigo_http,erro_detalhe')
          .order('data_envio', { ascending: false }).order('id', { ascending: false }).range(de, ate)),
        buscarTudo<{ id: number; iniciado_em: string; detalhes: unknown }>((de, ate) => supabase.from('sync_logs')
          .select('id,iniciado_em,detalhes').eq('tipo', 'n8n_asaas_erro')
          .order('iniciado_em', { ascending: false }).order('id', { ascending: false }).range(de, ate)),
      ])
      setCobrancas(lancamentos)
      setEnvios(eventos)
      setFalhasFluxo(logs.map(lerFalha))
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : String(falha))
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    setLimite(PAGE_SIZE)
    setAberto(null)
  }, [aba, mes, dia, busca])

  const itens = useMemo(() => {
    const termo = busca.trim().toLocaleLowerCase('pt-BR')
    return montarItens(cobrancas, envios, { mes, dia })
      .filter((item) => !termo || (item.cobranca.cliente || '').toLocaleLowerCase('pt-BR').includes(termo))
  }, [cobrancas, envios, mes, dia, busca])

  const fluxo = useMemo(
    () => (busca.trim() ? [] : falhasFluxo.filter((f) => noPeriodo(dataLocal(f.iniciado_em), { mes, dia }))),
    [falhasFluxo, mes, dia, busca],
  )

  // Pontos do seletor: verde nos dias com envio, vermelho nos dias com erro pendente.
  const marcas = useMemo(() => {
    const doMes = montarItens(cobrancas, envios, { mes, dia: '' }).filter((item) => item.grupo === 'falhou')
    return {
      certo: new Set(envios.filter(deuCerto).map((envio) => dataLocal(envio.data_envio))),
      erro: new Set(linhasPorDia(doMes, { mes, dia: '' }).map((linha) => linha.dia)),
    }
  }, [cobrancas, envios, mes])

  const porGrupo = (grupo: Grupo) => itens.filter((item) => item.grupo === grupo)
  const lista = linhasPorDia(porGrupo(aba), { mes, dia })
  const resolvidos = linhasPorDia(porGrupo('resolvido'), { mes, dia })

  const [ano, numeroMes] = mes.split('-').map(Number)
  const tituloPeriodo = dia
    ? dia === hoje ? 'hoje' : `em ${formatDate(dia)}`
    : `em ${nomeMes.format(new Date(ano, numeroMes - 1, 1))}`

  const irParaMes = (novo: string) => { setMes(novo); setDia('') }

  const alternar = (chave: string) => setAberto((atual) => (atual === chave ? null : chave))

  return (
    <div className="space-y-6">
      <header>
        <div className="flex items-center gap-2">
          <h2 className="font-headline text-xl font-bold tracking-tight text-gray-900">Monitoramento</h2>
          <button type="button" onClick={load} disabled={loading} aria-label="Atualizar" title="Atualizar" className={`rounded-lg p-2 text-gray-500 hover:bg-white hover:text-gray-900 disabled:opacity-50 ${foco}`}>
            <RefreshCw size={17} aria-hidden="true" className={loading ? 'motion-safe:animate-spin' : ''} />
          </button>
        </div>

      </header>

      <FiltroDias mes={mes} dia={dia} hoje={hoje} comEnvio={marcas.certo} comErro={marcas.erro} onMes={irParaMes} onDia={setDia} />

      {erro ? (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <AlertCircle size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          <p className="break-words"><strong>Não foi possível carregar.</strong> {erro}</p>
        </div>
      ) : loading ? (
        <div role="status" className="flex min-h-72 items-center justify-center gap-3 text-sm text-gray-500">
          <Loader2 size={22} aria-hidden="true" className="motion-safe:animate-spin" /> Carregando…
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3" role="group" aria-label="Escolher o que ver">
            {abas.map(({ id, titulo, legenda, icon: Icon, cor, ativo }) => (
              <button key={id} type="button" aria-pressed={aba === id} onClick={() => setAba(id)} className={`flex items-center gap-3 rounded-xl border bg-white px-4 py-3 text-left transition-colors ${foco} ${aba === id ? ativo : 'border-gray-200 hover:border-gray-400'}`}>
                <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${cor}`}><Icon size={13} strokeWidth={3} aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold text-gray-900">{titulo}</span>
                  <span className="block text-[11px] text-gray-500">{legenda}</span>
                </span>
                <span className="font-headline text-xl font-bold tabular-nums text-gray-900">{porGrupo(id).length}</span>
              </button>
            ))}
          </div>

          <div className="relative">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input type="search" name="cliente" autoComplete="off" aria-label="Buscar cliente" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cliente…" className={`w-full rounded-xl border border-gray-200 bg-white py-2 pl-9 pr-3 text-xs text-gray-900 ${foco}`} />
          </div>

          <section aria-live="polite" className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
            {lista.length === 0 ? (
              <p className="px-4 py-12 text-center text-xs text-gray-500">
                {aba === 'falhou' ? `Nenhum erro pendente ${tituloPeriodo}.` : aba === 'certo' ? `Nenhum envio confirmado ${tituloPeriodo}.` : `Nada aguardando ${tituloPeriodo}.`}
              </p>
            ) : (
              <Dias linhas={lista.slice(0, limite)} todas={lista} aba={aba} hoje={hoje} aberto={aberto} onClick={alternar} />
            )}
            {lista.length > limite && (
              <button type="button" onClick={() => setLimite((n) => n + PAGE_SIZE)} className={`w-full border-t border-gray-100 py-2.5 text-xs font-semibold text-blue-700 hover:bg-gray-50 ${foco}`}>Mostrar mais ({lista.length - limite})</button>
            )}
          </section>

          {aba === 'falhou' && resolvidos.length > 0 && (
            <Recolhido titulo={`Erros já resolvidos (${resolvidos.length})`} legenda="Não precisa fazer nada">
              <Dias linhas={resolvidos} todas={resolvidos} aba="falhou" hoje={hoje} aberto={aberto} onClick={alternar} />
            </Recolhido>
          )}

          {aba === 'falhou' && fluxo.length > 0 && (
            <Recolhido titulo={`Falhas da automação (${fluxo.length})`} legenda="Erro do n8n, sem cliente identificado">
              <ul className="divide-y divide-gray-100">
                {fluxo.map((falha) => (
                  <li key={falha.id} className="px-4 py-2.5 text-xs">
                    <p className="text-xs tabular-nums text-gray-500">{dataHora.format(new Date(falha.iniciado_em))}</p>
                    <p className="mt-0.5 break-words text-gray-700">{falha.texto}</p>
                  </li>
                ))}
              </ul>
            </Recolhido>
          )}

          <p className="text-xs text-gray-500">O período considera a data do envio. Cobranças sem envio entram pela data de vencimento.</p>
        </>
      )}
    </div>
  )
}

function FiltroDias({ mes, dia, hoje, comEnvio, comErro, onMes, onDia }: {
  mes: string
  dia: string
  hoje: string
  comEnvio: Set<string>
  comErro: Set<string>
  onMes: (mes: string) => void
  onDia: (dia: string) => void
}) {
  const faixa = useRef<HTMLDivElement>(null)
  const [ano, numero] = mes.split('-').map(Number)
  const dias = Array.from({ length: new Date(ano, numero, 0).getDate() }, (_, i) => `${mes}-${String(i + 1).padStart(2, '0')}`)
  const titulo = (ano === Number(hoje.slice(0, 4)) ? soMes : nomeMes).format(new Date(ano, numero - 1, 1))

  // Em telas estreitas, deixa o dia escolhido (ou hoje) visível.
  useEffect(() => {
    const caixa = faixa.current
    const alvo = caixa?.querySelector<HTMLElement>('[data-alvo]')
    if (caixa && alvo) caixa.scrollLeft = alvo.offsetLeft - caixa.clientWidth / 2
  }, [mes, dia])

  const atalho = (ativo: boolean) => `rounded-lg px-3 py-1 text-xs font-semibold ${foco} ${ativo ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2">
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Mês anterior" title="Mês anterior" onClick={() => onMes(somarMes(mes, -1))} className={`rounded-md p-1 text-gray-400 hover:text-gray-900 ${foco}`}><ChevronLeft size={15} aria-hidden="true" /></button>
          <span className="text-[13px] font-bold text-gray-900 first-letter:uppercase">{titulo}</span>
          <button type="button" aria-label="Próximo mês" title="Próximo mês" onClick={() => onMes(somarMes(mes, 1))} className={`rounded-md p-1 text-gray-400 hover:text-gray-900 ${foco}`}><ChevronRight size={15} aria-hidden="true" /></button>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" aria-pressed={!dia} onClick={() => onDia('')} className={atalho(!dia)}>Mês inteiro</button>
          <button type="button" aria-pressed={dia === hoje} onClick={() => { onMes(hoje.slice(0, 7)); onDia(hoje) }} className={atalho(dia === hoje)}>Hoje</button>
        </div>
      </div>

      <div ref={faixa} role="group" aria-label="Escolher o dia" className="relative flex gap-1 overflow-x-auto p-0.5">
        {dias.map((data) => {
          const [a, m, d] = data.split('-').map(Number)
          const ativo = dia === data
          const erro = comErro.has(data)
          const envio = comEnvio.has(data)
          const situacao = erro ? ', com erro' : envio ? ', com envio' : ''
          return (
            <button
              key={data}
              type="button"
              aria-pressed={ativo}
              aria-label={`Dia ${d}${situacao}`}
              data-alvo={ativo || (!dia && data === hoje) ? true : undefined}
              onClick={() => onDia(ativo ? '' : data)}
              className={`flex min-w-8 flex-1 flex-col items-center rounded-lg border py-1 ${foco} ${ativo ? 'border-gray-900 bg-gray-900 text-white' : data === hoje ? 'border-gray-900 text-gray-900 hover:bg-gray-100' : 'border-transparent text-gray-700 hover:bg-gray-100'}`}
            >
              <span className={`text-[10px] uppercase ${ativo ? 'text-gray-300' : 'text-gray-400'}`}>{letraSemana.format(new Date(a, m - 1, d))}</span>
              <span className="text-[13px] font-semibold tabular-nums">{d}</span>
              <span aria-hidden="true" className={`mt-0.5 h-1.5 w-1.5 rounded-full ${erro ? 'bg-red-500' : envio ? 'bg-emerald-500' : 'bg-transparent'}`} />
            </button>
          )
        })}
      </div>
    </div>
  )
}

function Recolhido({ titulo, legenda, children }: { titulo: string; legenda: string; children: React.ReactNode }) {
  return (
    <details className="group overflow-hidden rounded-2xl border border-gray-200 bg-white">
      <summary className={`flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-gray-50 ${foco}`}>
        <ChevronDown size={16} aria-hidden="true" className="text-gray-400 transition-transform group-open:rotate-180" />
        <span className="text-[13px] font-semibold text-gray-700">{titulo}</span>
        <span className="text-[11px] text-gray-500">{legenda}</span>
      </summary>
      <div className="border-t border-gray-100">{children}</div>
    </details>
  )
}

/** Quando deu certo: WhatsApp em verde, e-mail em azul. */
function CanaisEnviados({ canal }: { canal: string | null }) {
  const canais = canaisDe(canal)
  if (!canais.length) return <>{nomeCanal(canal)}</>
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      {canais.includes('whatsapp') && <span className="inline-flex items-center gap-1 font-semibold text-emerald-700"><MessageCircle size={13} aria-hidden="true" />WhatsApp</span>}
      {canais.includes('email') && <span className="inline-flex items-center gap-1 font-semibold text-blue-700"><Mail size={13} aria-hidden="true" />E-mail</span>}
    </span>
  )
}

function Canais({ canal }: { canal: string | null }) {
  const canais = canaisDe(canal)
  if (!canais.length) return null
  return (
    <span className="inline-flex items-center gap-1" aria-hidden="true">
      {canais.includes('whatsapp') && <MessageCircle size={14} aria-hidden="true" />}
      {canais.includes('email') && <Mail size={14} aria-hidden="true" />}
    </span>
  )
}

const diaSemana = new Intl.DateTimeFormat('pt-BR', { weekday: 'long' })

function tituloDia(dia: string, aba: Aba, hoje: string) {
  if (!dia) return 'Sem data'
  const [a, m, d] = dia.split('-').map(Number)
  const semana = dia === hoje ? 'hoje' : diaSemana.format(new Date(a, m - 1, d))
  const data = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`
  return `${aba === 'aguardando' ? 'Vence ' : ''}${data} · ${semana}`
}

function Dias({ linhas, todas, aba, hoje, aberto, onClick }: { linhas: Linha[]; todas: Linha[]; aba: Aba; hoje: string; aberto: string | null; onClick: (chave: string) => void }) {
  const dias = [...new Set(linhas.map((linha) => linha.dia))]
  return (
    <>
      {dias.map((dia) => {
        const total = todas.filter((linha) => linha.dia === dia).length
        return (
          <div key={dia}>
            <h3 className="flex items-baseline justify-between border-y border-gray-200 bg-gray-100 px-4 py-1.5 text-xs font-bold text-gray-800">
              <span>{tituloDia(dia, aba, hoje)}</span>
              <span className="text-[11px] font-medium tabular-nums text-gray-500">{total} cliente{total === 1 ? '' : 's'}</span>
            </h3>
            <ul className="divide-y divide-gray-100">
              {linhas.filter((linha) => linha.dia === dia).map((linha) => <Cartao key={linha.chave} linha={linha} aberto={aberto === linha.chave} onClick={() => onClick(linha.chave)} />)}
            </ul>
          </div>
        )
      })}
    </>
  )
}

function Cartao({ linha, aberto, onClick }: { linha: Linha; aberto: boolean; onClick: () => void }) {
  const { item, canal, descricao } = linha
  const { cobranca, grupo, historico } = item
  const { icon: Icon, cor, texto, rotulo } = visual[grupo]
  const situacao = grupo === 'falhou' ? `${canal} não enviado` : canal

  return (
    <li className={grupo === 'falhou' ? 'border-l-4 border-l-red-600' : ''}>
      <button type="button" aria-expanded={aberto} onClick={onClick} className={`flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600`}>
        <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${cor}`}><Icon size={13} strokeWidth={3} aria-hidden="true" /><span className="sr-only">{rotulo}</span></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-gray-900">{cobranca.cliente || 'Cliente não identificado'}</span>
          {situacao && <span className={`flex items-center gap-1.5 text-xs font-medium ${texto}`}>{grupo === 'certo' ? <CanaisEnviados canal={canal} /> : <><Canais canal={canal} />{situacao}</>}</span>}
          {descricao && <span className="block break-words text-[11px] text-gray-500">{descricao}</span>}
          <span className="mt-1 block text-[11px] tabular-nums text-gray-500 sm:hidden">{cobranca.valor == null ? '—' : formatCurrency(cobranca.valor)} · vence {formatDate(cobranca.vencimento)}</span>
        </span>
        <span className="hidden shrink-0 text-right sm:block">
          <span className="block text-[13px] font-semibold tabular-nums text-gray-900">{cobranca.valor == null ? '—' : formatCurrency(cobranca.valor)}</span>
          <span className="block text-[11px] tabular-nums text-gray-500">vence {formatDate(cobranca.vencimento)}</span>
        </span>
        <ChevronDown size={16} aria-hidden="true" className={`shrink-0 text-gray-400 transition-transform ${aberto ? 'rotate-180' : ''}`} />
      </button>

      {aberto && (
        <div className="bg-gray-50 px-4 py-3 sm:pl-[52px]">
          <p className="text-xs text-gray-600">Pagamento: <strong>{cobranca.status_pagamento || '—'}</strong>{cobranca.forma_pgt ? ` · ${cobranca.forma_pgt}` : ''}</p>
          {historico.length === 0 ? (
            <p className="mt-2 text-xs text-gray-500">Nenhum envio registrado para esta cobrança.</p>
          ) : (
            <ol className="mt-2 space-y-2">
              {historico.map((envio) => (
                <li key={envio.id} className="flex items-start gap-2 text-xs">
                  {deuCerto(envio) ? <Check size={14} strokeWidth={3} aria-label="Enviado" className="mt-0.5 shrink-0 text-emerald-600" />
                    : falhou(envio) ? <X size={14} strokeWidth={3} aria-label="Erro" className="mt-0.5 shrink-0 text-red-600" />
                      : <Clock3 size={14} aria-label="Sem confirmação" className="mt-0.5 shrink-0 text-amber-600" />}
                  <div className="min-w-0">
                    <p className="text-gray-800">
                      <span className="tabular-nums">{dataHora.format(new Date(envio.data_envio))}</span> · {deuCerto(envio) ? <CanaisEnviados canal={envio.canal_envio} /> : nomeCanal(envio.canal_envio)}
                      {envio.origem ? ` · ${envio.origem === 'manual' ? 'manual' : 'automático'}` : ''}
                      {envio.observacao ? ` · ${envio.observacao}` : ''}
                    </p>
                    {envio.erro_detalhe && <p className="break-words text-red-700">{envio.erro_detalhe}{envio.codigo_http ? ` (HTTP ${envio.codigo_http})` : ''}{envio.tentativas && envio.tentativas > 1 ? ` · ${envio.tentativas} tentativas` : ''}</p>}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </li>
  )
}
