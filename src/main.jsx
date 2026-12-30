import { StrictMode, Suspense, createContext, lazy, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import OperatorDashboard, { operatorEmployeeKey } from './OperatorDashboard.jsx'
import { EmployeeInfoModal } from './PauseUsage.jsx'
import PasswordRecovery from './PasswordRecovery.jsx'
import PasswordHistoryModal from './PasswordHistoryModal.jsx'
import OrderDetails from './OrderDetails.jsx'
import OfferOverview from './OfferOverview.jsx'
import RejectOfferModal from './RejectOfferModal.jsx'
import RejectionReasonModal from './RejectionReasonModal.jsx'
import { rejectable } from '../server/offerRejection.js'
// The notice of a refused offer opens its "Ver motivo" on the list of offers (event and session key).
const rejectionOpenKey = 'gmac-offer-rejection-open'
const labelOpenKey = 'gmac-label-quote-open'
import { CreatingOfferBadge, TakeOverOfferModal, DiscardOfferModal } from './CreatingOffer.jsx'
import { AnalyseOfferModal, OfferAnalysisModal, OfferAnalysisNote, OfferAnalysisStrip } from './OfferAnalysis.jsx'
import { inAnalysis, isCreating, offerStage, openOffer, savedProposal } from '../server/offerAnalysis.js'
import { useOfferPresence } from './offerPresence.js'
import OfferQuantityModal, { QuantityUnitSelect, quantityPending, quantityText } from './OfferQuantityModal.jsx'
import DeclineProposalModal, { UndoDeclineModal, UndoRejectModal, AcceptOfferModal, UndoAcceptModal } from './DeclineProposalModal.jsx'
import OfferAttachments, { FilesField, sendFiles } from './OfferAttachments.jsx'
import { AddOfferItemModal, ItemDescriptions, ItemValuesTable, ItemsFields, OfferItemsStrip, ItemsQuantity, OfferOrdersModal, RemoveOfferItemModal, acceptedItemsText, itemFilled, moreItemsText } from './OfferItems.jsx'
import { MAIN_ITEM, combinedResources, hasOwnTitle, hasPendingQuantity, isMultiItem, titleItemsText, workTitle, itemIdOf, itemOrderCodes, itemView, offerItemList, offerLocked, pendingOfferItems, singleItemReason } from '../server/offerItems.js'
import RejectMaterialRequestModal from './RejectMaterialRequestModal.jsx'
import { MaterialRequestModal, MaterialRequestHistoryModal } from './MaterialRequestModals.jsx'
import PendingMaterialsModal from './PendingMaterialsModal.jsx'
import AdminHome from './AdminHome.jsx'
import { calculatorFormats, calculatorMaterials, calculatorWeight, conversionOptions } from './calculatorData.js'
import NotificationsButton from './NotificationsButton.jsx'
import UpdateCountdown from './UpdateCountdown.jsx'
import ReportsScreen from './ReportsScreen.jsx'
import LaborServicesScreen from './LaborServicesScreen.jsx'
import AccountSettings from './AccountSettings.jsx'
import PayablesScreen from './PayablesScreen.jsx'
import AdminWorkspace from './AdminWorkspace.jsx'
import SimpleRegistryScreen from './SimpleRegistryScreen.jsx'
import RequestersScreen, { contactKinds } from './RequestersScreen.jsx'
import { RegistryToolbar, SortHeader, documentLabel, useRegistryList, SortableRows, useTableSort } from './RegistryList.jsx'
import { bySector, parseSectors, sectorsOf } from './machineSectors.js'
import ServicePanelRow, { collaboratorNames, panelDeadline, panelDuration } from './ServicePanelRow.jsx'
import InvoiceWaitingBlock, { invoiceWaitingRows } from './InvoiceWaitingBlock.jsx'
import InvoicedBlock, { invoicedRows } from './InvoicedBlock.jsx'
import { approvedLabel, awaitingInvoice, recentlyInvoiced } from './invoiceWaiting.js'
import PieceNameInput from './PieceNameInput.jsx'
import ClientNameInput from './ClientNameInput.jsx'
import WorkNumbers from './WorkNumbers.jsx'
import { useClientCity } from './clientCity.js'
import RequesterNameInput, { RequesterListInput } from './RequesterNameInput.jsx'
import { offerRequesterNames, requestersLabel } from '../server/offerRequesters.js'
import ProposalEmailModal, { ProposalEmailHistory } from './ProposalEmailModal.jsx'
import { LostQuoteLine, QuoteAgainNote, QuoteNumberModal, QuoteStatusNote, quoteChangesOf, useQuoteDiscard, withQuoteChoice } from './QuoteStatus.jsx'
import { clearQuoteIntent, quoteIntentOf, setQuoteIntent } from './quoteIntent.js'
import { changesPrice } from '../server/quoteData.js'
import { currentQuote } from '../server/quoteStatus.js'
import StagesScreen from './StagesScreen.jsx'
import { documentDigits, documentKind, maskClientDocument } from '../server/clientDocument.js'
import DownloadLink from './DownloadLink.jsx'
import { cachedResource, downloadFile } from './payablesApi.js'
import { PayableModal } from './PayableModal.jsx'
import BatchSettlementScreen from './BatchSettlementScreen.jsx'
import ReceivablesScreen from './ReceivablesScreen.jsx'
import TreasuryScreen from './TreasuryScreen.jsx'
import AccountPlanScreen from './AccountPlanScreen.jsx'
import DreScreen from './DreScreen.jsx'
import DreAdjustmentsScreen from './DreAdjustmentsScreen.jsx'
import SupportTicketsScreen from './SupportTicketsScreen.jsx'
import NotesScreen from './NotesScreen.jsx'
// Ferramentas PDF: loaded only when opened (the PDF engine and its libraries never load with the rest of the portal).
const PdfToolsScreen = lazy(() => import('./pdfTools/PdfToolsScreen.jsx'))
import NotesButton from './NotesButton.jsx'
import DeveloperScreen from './DeveloperScreen.jsx'
import { isDeveloper } from '../server/developers.js'
import { todayBahia } from '../server/payableRules.js'
import { installClientLog } from './clientLog.js'
import { SESSION_EXPIRED_EVENT, installApiSession } from './apiSession.js'
import { useUserActivity } from './useUserActivity.js'
import CashFlowScreen from './CashFlowScreen.jsx'
import StockPurchaseFinance, { purchasedQuantity } from './StockPurchaseFinance.jsx'
import StockEntryModal from './StockEntryModal.jsx'
import { EntryDetails, StockEntryBadge, canLinkEntry, loadStockEntries } from './StockEntriesModal.jsx'
import BankStatementsScreen from './BankStatementsScreen.jsx'
import OrderInvoiceModal from './OrderInvoiceModal.jsx'
import LabelQuoteModal from './LabelQuoteModal.jsx'
import CompleteOperatorModal from './CompleteOperatorModal.jsx'
import { ProposalDeadlineCell, ProposalDeadlineDetail, ProposalDeadlineField } from './ProposalDeadline.jsx'
import { proposalDeadlineBadge, proposalDue, urgentFirst } from '../server/proposalDeadlineRules.js'
import { requestDay } from '../server/retroactiveEntry.js'
import EmailTemplatesScreen from './EmailTemplatesScreen.jsx'
import { labelApprovedText, labelQuoteOffer, labelQuotePendingText } from '../server/labelQuoteRules.js'
import ExportMenu from './ExportMenu.jsx'
import { exportOfferList, offerExportRow } from './offerListExport.js'
import { exportServiceList, serviceExportRow } from './serviceListExport.js'
import { WorkFilterChips, WorkFiltersButton } from './WorkFilters.jsx'
import { describeWorkFilters, emptyWorkFilters, matchesWorkFilters, normalizeWorkFilters, offerFacts, orderFacts } from './workFilters.js'
import { createWorkSearch, workSearchPlaceholder } from './workSearch.js'
import ProposalDocumentModal, { modelLabel } from './ProposalDocumentModal.jsx'
import { parseMoney } from './MoneyInput.jsx'
import { EmailAgainConfirm, ProposalAgainConfirm } from './ProposalRepeatConfirm.jsx'
import { DesiredDate, ExecutionTermField, ExecutionTermModal } from './ExecutionTerm.jsx'
import { isDay, termDays, termOf, termOrder, termText } from '../server/executionTerm.js'
import LoginBrandPanel from './LoginBrandPanel.jsx'
import VexoSignature from './VexoSignature.jsx'
import { SeasonBackdrop, SeasonCardDecor, SeasonFooter, seasonClassName, useLoginSeason } from './loginThemes/LoginSeason.jsx'
import { BirthdayGreeting, birthdayPreview, firstName, isBirthday } from './loginThemes/Birthday.jsx'
import SectorPicker from './SectorPicker.jsx'
import OperatorMachinePicker from './OperatorMachinePicker.jsx'
import PlanningScreen from './PlanningScreen.jsx'
import NestleQuotesScreen from './NestleQuotesScreen.jsx'
import ProductivityScreen from './ProductivityScreen.jsx'
import ServiceStageEditor from './ServiceStageEditor.jsx'
import MaterialAppearance, { MaterialIconFilter, MaterialVisual } from './MaterialAppearance.jsx'
import { StockCategoriesModal, useStockCategories } from './StockCategories.jsx'
import { adminMaterialIcons, iconIn, materialIcons } from '../server/materialIcons.js'
import ResourceAnalysis, { useResourceAnalysis } from './ResourceAnalysis.jsx'
import ResourceInfoModal from './ResourceInfoModal.jsx'
import RegistryHistoryModal, { RegistryInfoButton } from './RegistryHistoryModal.jsx'
import RegistryWorkModal from './RegistryWorkModal.jsx'
import { upper } from './displayCase.js'
import SeparationsScreen from './SeparationsScreen.jsx'
import ReceivedInvoicesScreen from './ReceivedInvoicesScreen.jsx'
import CreditCardsScreen from './CreditCardsScreen.jsx'
import FixedAssetsScreen from './FixedAssetsScreen.jsx'
import { keepAssetLink, waitingAsset } from './fixedAssetLink.js'
import OfferInfoEditModal from './OfferInfoEditModal.jsx'
import MachineUsageBI from './MachineUsageBI.jsx'
import ScreenErrorBoundary from './ScreenErrorBoundary.jsx'
import NewVersionPrompt, { OutdatedVersionButton } from './NewVersionPrompt.jsx'
import { useMobileModal } from './useMobileModal.js'
import { ThemeContext, useAccountAppearance, useAccountTheme } from './accountTheme.js'
import { FlyoutGroup, usePhoneMenu, useSidebarFlyout } from './SidebarFlyout.jsx'
import { MENU_GROUPS, groupKey, menuOrder, pageAllowed, pageLabel } from '../server/menuOrder.js'
import { latestOnly, pollWhileVisible } from './polling.js'
import { newId } from './newId.js'
import { Boxes, WalletMinimal, FileInput, Hourglass, TableProperties, LayoutGrid, Eye, FileStack, Hash, Link2, PackageMinus, Ticket, Tag, Terminal, NotebookPen, History, Monitor, Minimize2, ArrowDownUp, Plus, Pencil, Trash2, Clock3, CreditCard, HandCoins, Banknote, Landmark, ChartColumn, Tags, FileChartColumn, FilePenLine, FolderTree, ChartNoAxesCombined, Truck, WalletCards, ChevronLeft, ChevronRight, ChevronDown, UsersRound, Warehouse, Menu, X, Info, ArrowLeft, ListChecks, Layers, CircleCheck, CircleX, ArrowUpDown, ArrowUp, ArrowDown, Building2, CirclePause, Power, Factory, Wrench, CalendarClock, Save, Contact, ShoppingCart, Mail, ListOrdered } from 'lucide-react'
import { amountWithPercent, proposalCosts, proposalPricing, osValueOf, hoursText, marginLimits, PROPOSAL_MARGIN_GAP } from '../server/proposalMath.js'
import { stageLabel, serviceDetails, serviceDescriptionText, readStageLayout, baseStageCode, nextPassageCode, stagePlanProblem, stagePlanPlace, offerServiceChoices, serviceChoices, serviceChoicesProblem, serviceChoicesPlace, setStageCatalog, onStageCatalogChange, defaultStageResource, stageContract, stageContractRow } from '../server/serviceStages.js'
import { contractMaterialUnit, contractOf, contractTitles } from '../server/contractTables.js'
import { findInventoryMaterial, materialsStock, normalizeSearch, purchaseMaterialRequests } from './offerResources.js'
import { deadlineCategories } from './serviceDeadline.js'
import { currentPieceProgress, emergenciesFirst } from './serviceProgress.js'
import { displayOrder, servicePanelOrders } from './servicePanels.js'
import useAutoScroll from './useAutoScroll.js'
import { pendingOrderMaterials } from '../server/pendingMaterials.js'
import { operationElapsed } from '../server/operationSessions.js'
import { formatQuantity, materialUnit, materialUnits, quantityStep, unitPriceLabel, wholeUnit } from '../server/materialUnits.js'
import { currentEntryMode, materialTotal, minutesLabel, switchEntryMode, withEntryMode } from '../server/entryMode.js'
import EntryModeChoice from './EntryModeChoice.jsx'
import { clearListStates, forgetScroll, readListState, saveListState, useSavedState, useScreenScroll } from './savedListState.js'
import { lockPageScroll } from './scrollLock.js'
import { readBody } from './responseBody.js'
import './styles.css'
import './desktop.css'
import './mobile.css'
import './tablet.css'
import './darkTheme.generated.css'
import './blackTheme.generated.css'
import './theme.css'
import './fontSize.generated.css'

async function apiRequest(url, options = {}) {
  const token = window.sessionStorage.getItem('gmac-admin-token')
  const response = await fetch(url, { ...options, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers } })
  const data = await readBody(response, options.method)
  // `code` and `data`: what the server sent with a refusal that asks for a confirmation (e.g. ACTIVE_SESSIONS in Editar OS).
  if (!response.ok) throw Object.assign(new Error(data.message || 'Não foi possível concluir a operação.'), { status: response.status, code: data.code, data })
  return data
}

const jsonOptions = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const loadMachineUsage = (url, signal) => apiRequest(url, { signal, cache: 'no-store' })
// The screens that show the offers and the OS of the portal, all from the same two lists (refreshWorkflow). The ones where an
// offer is edited (Detalhes da oferta, Fazer proposta) are left out: they read again when something is saved.
const workflowScreens = ['Dashboard', 'Ofertas e serviços', 'Oferta', 'Serviços em andamento', 'Serviços concluídos', 'Ordem de serviço', 'Pedidos', 'Planejamento', 'Orçamentos Nestlé', 'Anotações e Tarefas']
// A plain day is shown as it is; a moment, on its day in Bahia (from 21:00 on it is already the next day in UTC).
const displayDate = (value) => value ? new Date(value).toLocaleDateString('pt-BR', { timeZone: /^\d{4}-\d{2}-\d{2}$/.test(value) ? 'UTC' : 'America/Bahia' }) : '—'
const currency = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// `itemId`: the item the file is of (server/offerItems.js); none, the whole offer.
async function uploadOfferAttachment(offerId, file, itemId = null) {
  return apiRequest(`/api/offers/${offerId}/attachments?name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(file.type || 'application/octet-stream')}${itemId ? `&item=${encodeURIComponent(itemId)}` : ''}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
  })
}

function UserIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.65-3.28 3.02-5 7-5s6.35 1.72 7 5" />
    </svg>
  )
}

function LockIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="5.5" y="10" width="13" height="10" rx="1.6" />
      <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" />
    </svg>
  )
}

function EyeIcon({ crossed }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2.5 12s3.2-5 9.5-5 9.5 5 9.5 5-3.2 5-9.5 5-9.5-5-9.5-5Z" />
      <circle cx="12" cy="12" r="2.25" />
      {crossed && <path d="m4 4 16 16" />}
    </svg>
  )
}

function Icon({ name, className = '' }) {
  const paths = {
    dashboard: <><path d="M3.5 10.5 12 3l8.5 7.5" /><path d="M5.5 9.5V21h13V9.5M9 21v-6h6v6" /></>,
    machines: <><rect x="7" y="4" width="10" height="16" rx="2" /><path d="M9.5 4V2.5h5V4M9.5 8h5M9.5 12h5M9.5 16h5" /></>,
    stock: <><path d="M3.5 8.5 12 4l8.5 4.5L12 13 3.5 8.5Z" /><path d="M3.5 8.5V16L12 20.5 20.5 16V8.5M12 13v7.5" /></>,
    separated: <><path d="M3.5 12.5h17M5.5 12.5V20M18.5 12.5V20" /><rect x="8" y="5" width="8" height="7.5" rx="1" /><path d="M12 5v3" /></>,
    'admin-stock': <><rect x="3.5" y="4" width="17" height="5" rx="1" /><path d="M5 9v10.5h14V9M10 13h4" /></>,
    employees: <><circle cx="9" cy="8" r="3" /><path d="M3.5 20c.5-3.2 2.35-5 5.5-5s5 1.8 5.5 5M17 11V5M14 8h6" /></>,
    admins: <><path d="M12 3.5 19 6v5.2c0 4.3-2.7 7.7-7 9.3-4.3-1.6-7-5-7-9.3V6l7-2.5Z" /><path d="M12 8v4M12 15.5h.01" /></>,
    calculator: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 7h8M8 11h2M14 11h2M8 15h2M14 15h2M8 18h2M14 18h2" /></>,
    offers: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 8h8M8 12h8M8 16h4" /></>,
    services: <><rect x="5" y="3.5" width="14" height="17" rx="1.5" /><path d="M8.5 8h7M8.5 12h7M8.5 16h4" /></>,
    clients: <><circle cx="9" cy="8" r="3" /><path d="M3.5 20c.5-3.2 2.35-5 5.5-5s5 1.8 5.5 5" /><circle cx="17" cy="9" r="2.2" /><path d="M15.2 15.3c2.8-.1 4.6 1.5 5.2 4.7" /></>,
    parts: <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" /><path d="m4.5 7.5 7.5 4 7.5-4M12 11.5V21" /></>,
    orders: <><path d="M6 3.5h9l3 3V20.5H6z" /><path d="M14.5 3.5v4h3.5M9 12h6M9 16h6" /></>,
    production: <><path d="M4 20.5h16M5.5 20.5V10l5-3v4l4-2v5l4-2v8" /><path d="M8 13.5h1M12 13.5h1M16 13.5h1" /></>,
    quality: <><path d="M12 3.5 19 6v5.2c0 4.3-2.7 7.7-7 9.3-4.3-1.6-7-5-7-9.3V6l7-2.5Z" /><path d="m8.5 12 2.2 2.2 4.8-5" /></>,
    reports: <><path d="M4 20V4M4 20h17" /><path d="m7 16 3-4 3 2 5-7" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M19 13.5a7.8 7.8 0 0 0 0-3l2-1.5-2-3.4-2.4 1a8 8 0 0 0-2.6-1.5L13.7 2h-3.4L10 5.1a8 8 0 0 0-2.6 1.5L5 5.6 3 9l2 1.5a7.8 7.8 0 0 0 0 3L3 15l2 3.4 2.4-1a8 8 0 0 0 2.6 1.5l.3 3.1h3.4l.3-3.1a8 8 0 0 0 2.6-1.5l2.4 1 2-3.4-2-1.5Z" /></>,
    search: <><circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 4.5 4.5" /></>,
    send: <><path d="m3 4 18 8-18 8 3.5-8L3 4Z" /><path d="M6 12h9" /></>,
    bell: <><path d="M5 17h14l-1.5-2v-4a5.5 5.5 0 0 0-11 0v4L5 17ZM10 20h4" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    edit: <><path d="m4 16.5-.7 3.7 3.7-.7L18.8 7.7a2.6 2.6 0 0 0-3.7-3.7L4 16.5Z" /><path d="m13.7 5.3 3.7 3.7" /></>,
    trash: <><path d="M4.5 7h15M10 11v5M14 11v5M6.5 7l.8 13h9.4l.8-13M9 7V4h6v3" /></>,
    eye: <><path d="M2.5 12s3.2-5 9.5-5 9.5 5 9.5 5-3.2 5-9.5 5-9.5-5-9.5-5Z" /><circle cx="12" cy="12" r="2.25" /></>,
    info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 10.5v5M12 7.7h.01" /></>,
    collapse: <><path d="m14 6-6 6 6 6" /><path d="M19 4v16" /></>,
    expand: <><path d="m10 6 6 6-6 6" /><path d="M5 4v16" /></>,
  }

  return <svg className={`icon ${className}`} viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>
}

const navigation = [
  ['Dashboard', 'dashboard'],
  ['Máquinas', 'machines'],
  ['Serviços', 'services'],
  ['Etapas', 'stages'],
  ['Estoque', 'stock'],
  ['Separado', 'separated'],
  ['Estoque Administrativo', 'admin-stock'],
  ['Pedidos', 'orders'],
  // Produtividade (2026-12-15): productive, idle and lunch hours of each employee; only for the administrators.
  ['Produtividade', 'productivity'],
  ['Calculadora de pesos e medidas', 'calculator'],
  ['Funcionários', 'employees'],
  ['Setores', 'sectors'],
  ['Razões de pausas', 'pause-reasons'],
  ['Bancos', 'banks'],
  ['CFOP', 'cfops'],
  ['Administradores', 'admins'],
  ['Serviços em andamento', 'services'],
  ['Serviços concluídos', 'completed-services'],
  ['Ofertas e serviços', 'offers'],
  // Orçamentos Nestlé (2026-12-12): the sheet of the quotes sent to Nestlé and their purchase orders.
  ['Orçamentos Nestlé', 'nestle-quotes'],
  ['Planejamento', 'planning'],
  ['Clientes', 'clients'],
  ['Solicitantes', 'requesters'],
  ['Compradores', 'buyers'],
  ['Modelos de e-mail', 'email-templates'],
  ['Contas a Pagar', 'payables'],
  ['Contas a Receber', 'receivables'],
  ['Tesouraria', 'treasury'],
  ['Fluxo de caixa', 'cash-flow'],
  ['Baixa em Lote', 'batch'],
  // Cartões (2026-12-18): the credit cards, their invoices and "Pagar fatura".
  ['Cartões', 'cards'],
  ['Conciliação bancária', 'bank'],
  ['Business Intelligence', 'bi'],
  ['DRE', 'dre'],
  ['Ajustes da DRE', 'dre-adjustments'],
  // Notas fiscais recebidas (2026-12-18): the NF-e and NFS-e issued to the companies, read from the tax authority.
  ['Notas fiscais recebidas', 'received-invoices'],
  ['Grupos de contas', 'account-groups'],
  ['Classificações', 'classifications'],
  ['Fornecedores', 'suppliers'],
  ['Relatórios', 'reports'],
  ['Ticket', 'ticket'],
  ['Configurações', 'settings'],
  // Patrimônio (2026-12-19): what the company owns, each thing with its number, right below Configurações.
  ['Patrimônio', 'fixed-assets'],
  // Ferramentas PDF (2026-12-10): join, split, edit, redact, protect and convert PDFs.
  ['Ferramentas PDF', 'pdf-tools'],
  // Anotações e Tarefas (2026-11-24): personal or shared annotations and tasks.
  ['Anotações e Tarefas', 'notes'],
  // Only for the developers (server/developers.js), right below Anotações e Tarefas.
  ['Desenvolvedor', 'developer'],
]

// Gestão Operacional: the factory's own resources (machines, labor services, stages and material orders). Almoxarifado, right
// below it: the two stocks.
// The groups of the menu and their screens (server/menuOrder.js); each person may put them in another order (Configurações
// › Menu lateral).
const groupNavigation = (key) => MENU_GROUPS[key].pages.map((label) => navigation.find(([name]) => name === label))
const operationalNavigation = groupNavigation('operational')
const isOperationalPage = (label) => operationalNavigation.some(([name]) => name === label)
const warehouseNavigation = groupNavigation('warehouse')
const isWarehousePage = (label) => warehouseNavigation.some(([name]) => name === label)
const registrationNavigation = groupNavigation('cadastros')
const isRegistrationPage = (label) => registrationNavigation.some(([name]) => name === label)
const financialNavigation = groupNavigation('finance')
const isFinancialPage = (label) => financialNavigation.some(([name]) => name === label)
const operationNavigation = groupNavigation('operation')
const isOperationPage = (label) => operationNavigation.some(([name]) => name === label)

const AdminIdentityContext = createContext(null)
const WorkspaceTabsContext = createContext(null)

// Each screen mounts its own sidebar; keeping the scroll here stops the menu from jumping between pages.
let sidebarScrollTop = 0

function Sidebar({ collapsed, onToggle, activeNav, onNavigate, onLogout }) {
  const user = useContext(AdminIdentityContext)
  const appearance = useAccountAppearance()
  // "Flyout menu" (SidebarFlyout.jsx): the screens of a group open beside the menu; "Clássico": inside it, as always.
  const phoneMenu = usePhoneMenu(), flyoutStyle = appearance?.menuStyle === 'flyout' && !phoneMenu
  const flyout = useSidebarFlyout(flyoutStyle)
  const [mobileOpen, setMobileOpen] = useState(false)
  const menuRef = useRef(null)
  const menuButtonRef = useRef(null)
  useEffect(() => {
    const breakpoint = window.matchMedia('(max-width: 760px)')
    const closeOnDesktop = () => { if (!breakpoint.matches) setMobileOpen(false) }
    breakpoint.addEventListener('change', closeOnDesktop)
    return () => breakpoint.removeEventListener('change', closeOnDesktop)
  }, [])
  useEffect(() => {
    if (!mobileOpen) return
    const main = menuRef.current.closest('.dashboard-shell').querySelector('main')
    main.inert = true
    const unlockScroll = lockPageScroll()
    menuRef.current.querySelector('.mobile-menu-close').focus()
    return () => {
      main.inert = false
      unlockScroll()
      menuButtonRef.current?.focus({ preventScroll: true })
    }
  }, [mobileOpen])
  function menuKeyDown(event) {
    if (!mobileOpen) return
    if (event.key === 'Escape') { event.preventDefault(); setMobileOpen(false) }
    if (event.key !== 'Tab') return
    const buttons = [...menuRef.current.querySelectorAll('button')].filter((button) => button.getClientRects().length && !button.disabled)
    const first = buttons[0], last = buttons.at(-1)
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }
  // A page of a group opens it from the first frame (each screen mounts its own menu), without flashing closed.
  const [operationalOpen, setOperationalOpen] = useState(() => isOperationalPage(activeNav) || window.sessionStorage.getItem('gmac-operational-open') === 'true')
  const [warehouseOpen, setWarehouseOpen] = useState(() => isWarehousePage(activeNav) || window.sessionStorage.getItem('gmac-warehouse-open') === 'true')
  const [registrationsOpen, setRegistrationsOpen] = useState(() => isRegistrationPage(activeNav) || window.sessionStorage.getItem('gmac-cadastros-open') === 'true')
  const [financialOpen, setFinancialOpen] = useState(() => isFinancialPage(activeNav) || window.sessionStorage.getItem('gmac-finance-open') === 'true')
  // Operação holds the daily screens, so it starts open until the person closes it.
  const [operationOpen, setOperationOpen] = useState(() => isOperationPage(activeNav) || window.sessionStorage.getItem('gmac-operation-open') !== 'false')
  const navRef = useRef(null), revealGroup = useRef(null), anchorGroup = useRef(null), spacerRef = useRef(null)
  const [navEdges, setNavEdges] = useState({ above: false, below: false })
  // A spacer keeps a just-closed group under the pointer, shrinking as the list scrolls back up.
  function fitSpacer() {
    const nav = navRef.current, spacer = spacerRef.current
    if (!nav || !spacer || !spacer.offsetHeight) return
    const natural = nav.scrollHeight - spacer.offsetHeight
    spacer.style.height = `${Math.max(0, nav.scrollTop + nav.clientHeight - natural)}px`
  }
  function updateNavEdges() {
    const nav = navRef.current
    if (!nav) return
    const next = { above: nav.scrollTop > 2, below: nav.scrollTop + nav.clientHeight < nav.scrollHeight - 2 }
    setNavEdges((current) => current.above === next.above && current.below === next.below ? current : next)
  }
  useLayoutEffect(() => {
    const nav = navRef.current
    if (nav) nav.scrollTop = sidebarScrollTop
  }, [])
  // Only a page change brings the current item into view; opening or closing a group never moves the list away from the pointer.
  useLayoutEffect(() => {
    const nav = navRef.current
    const selected = nav?.querySelector('.nav-item--active')
    if (selected && window.matchMedia('(min-width: 1101px)').matches) {
      const viewport = nav.getBoundingClientRect(), item = selected.getBoundingClientRect()
      if (item.bottom > viewport.bottom) nav.scrollTop += item.bottom - viewport.bottom + 8
      else if (item.top < viewport.top) nav.scrollTop -= viewport.top - item.top + 8
      sidebarScrollTop = nav.scrollTop
    }
    updateNavEdges()
  }, [activeNav, collapsed, flyoutStyle])
  useLayoutEffect(() => {
    const nav = navRef.current, id = revealGroup.current, anchor = anchorGroup.current
    revealGroup.current = null
    anchorGroup.current = null
    if (nav && anchor) {
      const header = nav.querySelector(`[aria-controls="${anchor.id}"]`)
      const target = nav.scrollTop + header.getBoundingClientRect().top - anchor.top
      const natural = nav.scrollHeight - spacerRef.current.offsetHeight
      spacerRef.current.style.height = `${Math.max(0, target + nav.clientHeight - natural)}px`
      nav.scrollTop = target
      sidebarScrollTop = nav.scrollTop
    }
    const group = id && nav?.querySelector(`#${id}`)
    if (group) {
      // Show as much of the opened group as fits while its header stays where it was clicked.
      const viewport = nav.getBoundingClientRect(), header = group.previousElementSibling.getBoundingClientRect(), menu = group.getBoundingClientRect()
      const shift = Math.min(menu.bottom - viewport.bottom + 8, header.top - viewport.top)
      if (shift > 0) nav.scrollTo({ top: nav.scrollTop + shift, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    }
    updateNavEdges()
  }, [operationalOpen, warehouseOpen, registrationsOpen, financialOpen, operationOpen])
  useEffect(() => {
    window.addEventListener('resize', updateNavEdges)
    return () => window.removeEventListener('resize', updateNavEdges)
  }, [])
  useEffect(() => {
    if (isOperationalPage(activeNav)) {
      setOperationalOpen(true)
      window.sessionStorage.setItem('gmac-operational-open', 'true')
    }
  }, [activeNav])
  useEffect(() => {
    if (isWarehousePage(activeNav)) {
      setWarehouseOpen(true)
      window.sessionStorage.setItem('gmac-warehouse-open', 'true')
    }
  }, [activeNav])
  useEffect(() => {
    if (isRegistrationPage(activeNav)) {
      setRegistrationsOpen(true)
      window.sessionStorage.setItem('gmac-cadastros-open', 'true')
    }
  }, [activeNav])
  useEffect(() => {
    if (isOperationPage(activeNav)) {
      setOperationOpen(true)
      window.sessionStorage.setItem('gmac-operation-open', 'true')
    }
  }, [activeNav])
  useEffect(() => {
    if (isFinancialPage(activeNav)) {
      setFinancialOpen(true)
      window.sessionStorage.setItem('gmac-finance-open', 'true')
    }
  }, [activeNav])
  function toggleOperational() {
    const next = !operationalOpen
    if (next) revealGroup.current = 'sidebar-operational-menu'
    else anchorGroup.current = { id: 'sidebar-operational-menu', top: navRef.current?.querySelector('[aria-controls="sidebar-operational-menu"]')?.getBoundingClientRect().top ?? 0 }
    setOperationalOpen(next)
    window.sessionStorage.setItem('gmac-operational-open', String(next))
  }
  function toggleWarehouse() {
    const next = !warehouseOpen
    if (next) revealGroup.current = 'sidebar-warehouse-menu'
    else anchorGroup.current = { id: 'sidebar-warehouse-menu', top: navRef.current?.querySelector('[aria-controls="sidebar-warehouse-menu"]')?.getBoundingClientRect().top ?? 0 }
    setWarehouseOpen(next)
    window.sessionStorage.setItem('gmac-warehouse-open', String(next))
  }
  function toggleRegistrations() {
    const next = !registrationsOpen
    if (next) revealGroup.current = 'sidebar-cadastros-menu'
    else anchorGroup.current = { id: 'sidebar-cadastros-menu', top: navRef.current?.querySelector('[aria-controls="sidebar-cadastros-menu"]')?.getBoundingClientRect().top ?? 0 }
    setRegistrationsOpen(next)
    window.sessionStorage.setItem('gmac-cadastros-open', String(next))
  }
  function toggleOperation() {
    const next = !operationOpen
    if (next) revealGroup.current = 'sidebar-operation-menu'
    else anchorGroup.current = { id: 'sidebar-operation-menu', top: navRef.current?.querySelector('[aria-controls="sidebar-operation-menu"]')?.getBoundingClientRect().top ?? 0 }
    setOperationOpen(next)
    window.sessionStorage.setItem('gmac-operation-open', String(next))
  }
  function toggleFinancial() {
    const next = !financialOpen
    if (next) revealGroup.current = 'sidebar-finance-menu'
    else anchorGroup.current = { id: 'sidebar-finance-menu', top: navRef.current?.querySelector('[aria-controls="sidebar-finance-menu"]')?.getBoundingClientRect().top ?? 0 }
    setFinancialOpen(next)
    window.sessionStorage.setItem('gmac-finance-open', String(next))
  }
  function navigationItem([label, icon]) {
    return <button className={`nav-item ${activeNav === label ? 'nav-item--active' : ''}`} key={label} type="button" title={pageLabel(label)} aria-label={pageLabel(label)} onClick={() => { setMobileOpen(false); onNavigate(label) }}>
      {['payables', 'receivables', 'treasury', 'cash-flow', 'batch', 'cards', 'bank', 'bi', 'dre', 'dre-adjustments', 'received-invoices', 'account-groups', 'classifications', 'suppliers', 'completed-services', 'sectors', 'pause-reasons', 'banks', 'cfops', 'planning', 'nestle-quotes', 'requesters', 'buyers', 'stages', 'ticket', 'email-templates', 'developer', 'notes', 'pdf-tools', 'productivity', 'fixed-assets'].includes(icon) ? (() => { const NavIcon = { cfops: Hash, planning: CalendarClock, 'nestle-quotes': TableProperties, payables: CreditCard, receivables: HandCoins, treasury: Banknote, 'cash-flow': ChartNoAxesCombined, batch: Layers, cards: WalletMinimal, bank: Landmark, bi: ChartColumn, dre: FileChartColumn, 'dre-adjustments': FilePenLine, 'received-invoices': FileInput, 'account-groups': FolderTree, classifications: Tags, suppliers: Truck, 'completed-services': ListChecks, sectors: Building2, 'pause-reasons': CirclePause, banks: Landmark, requesters: Contact, buyers: ShoppingCart, stages: ListOrdered, ticket: Ticket, 'email-templates': Mail, developer: Terminal, notes: NotebookPen, 'pdf-tools': FileStack, productivity: Hourglass, 'fixed-assets': Boxes }[icon]; return <NavIcon className="icon nav-icon" size={20} /> })() : <Icon name={icon} className="nav-icon" />}
      <span>{pageLabel(label)}</span>
    </button>
  }
  // The groups, in the order the person chose (Configurações › Menu lateral); Início always comes first.
  const menu = appearance?.menu?.order || menuOrder(null)
  const sidebarGroups = {
    [groupKey('operational')]: { key: 'operational', id: 'sidebar-operational-menu', Icon: Wrench, open: operationalOpen, toggle: toggleOperational, isPage: isOperationalPage },
    [groupKey('warehouse')]: { key: 'warehouse', id: 'sidebar-warehouse-menu', Icon: Warehouse, open: warehouseOpen, toggle: toggleWarehouse, isPage: isWarehousePage },
    [groupKey('cadastros')]: { key: 'cadastros', id: 'sidebar-cadastros-menu', Icon: UsersRound, open: registrationsOpen, toggle: toggleRegistrations, isPage: isRegistrationPage },
    [groupKey('operation')]: { key: 'operation', id: 'sidebar-operation-menu', Icon: Factory, open: operationOpen, toggle: toggleOperation, isPage: isOperationPage },
    [groupKey('finance')]: { key: 'finance', id: 'sidebar-finance-menu', Icon: WalletCards, open: financialOpen, toggle: toggleFinancial, isPage: isFinancialPage, hidden: user?.role === 'staff' },
  }
  function groupItem({ key, id, Icon: GroupIcon, open, toggle, isPage }) {
    const label = MENU_GROUPS[key].label
    const pages = menu.groups[key].filter((page) => pageAllowed(page, user?.role)).map((page) => navigation.find(([name]) => name === page)).filter(Boolean).map(navigationItem)
    if (flyoutStyle) return <FlyoutGroup key={key} groupKey={key} id={id} label={label} Icon={GroupIcon} active={isPage(activeNav)} flyout={flyout}>{pages}</FlyoutGroup>
    return <div className="sidebar-nav-group" key={key}>
      <button className={`nav-item sidebar-nav-group-toggle ${!open && isPage(activeNav) ? 'nav-item--active' : ''}`} type="button" title={label} aria-label={label} aria-expanded={open} aria-controls={id} onClick={toggle}>
        <GroupIcon className="icon nav-icon" size={20} aria-hidden="true" /><span>{label}</span>{open ? <ChevronDown className="sidebar-group-chevron" size={15} aria-hidden="true" /> : <ChevronRight className="sidebar-group-chevron" size={15} aria-hidden="true" />}
      </button>
      <div className="sidebar-submenu" id={id} hidden={!open}>{pages}</div>
    </div>
  }
  const name = user?.name || 'Administrador'
  const words = name.trim().split(/\s+/)
  const initials = [words[0], words.length > 1 ? words.at(-1) : ''].map((word) => word?.[0] || '').join('').toUpperCase()
  return (
    <>
    <button ref={menuButtonRef} className="mobile-menu-open" type="button" aria-label="Abrir menu de navegação" aria-expanded={mobileOpen} aria-controls="admin-navigation" onClick={() => setMobileOpen(true)}><Menu size={23} aria-hidden="true" /></button>
    {mobileOpen && <button className="mobile-menu-backdrop" type="button" aria-label="Fechar menu de navegação" tabIndex={-1} onClick={() => setMobileOpen(false)} />}
    <aside ref={menuRef} id="admin-navigation" className={`sidebar ${collapsed ? 'sidebar--collapsed' : ''} ${mobileOpen ? 'sidebar--mobile-open' : ''}`} role={mobileOpen ? 'dialog' : undefined} aria-modal={mobileOpen || undefined} aria-label={mobileOpen ? 'Menu de navegação' : undefined} onKeyDown={menuKeyDown}>
      <div className="sidebar-logo">
        <img src="/images/gmac-logo-transparent.png" alt="GMAC Metalúrgica" />
        <button className="mobile-menu-close" type="button" onClick={() => setMobileOpen(false)} aria-label="Fechar menu"><X size={22} aria-hidden="true" /></button>
        <button className="sidebar-toggle" type="button" onClick={onToggle} aria-label={collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}>
          <Icon name={collapsed ? 'expand' : 'collapse'} />
        </button>
      </div>
      <nav ref={navRef} className={`sidebar-nav${navEdges.above ? ' sidebar-nav--more-above' : ''}${navEdges.below ? ' sidebar-nav--more-below' : ''}`} aria-label="Navegação principal" onScroll={(event) => { sidebarScrollTop = event.currentTarget.scrollTop; fitSpacer(); updateNavEdges() }}>
        {[navigationItem(navigation[0]), ...menu.top.flatMap((item) => {
          const group = sidebarGroups[item]
          if (group) return group.hidden ? [] : [groupItem(group)]
          if (item === 'Desenvolvedor' && !isDeveloper(user)) return []
          const page = navigation.find(([name]) => name === item)
          return page ? [navigationItem(page)] : []
        })]}
        <div ref={spacerRef} className="sidebar-nav-spacer" aria-hidden="true" />
      </nav>
      <div className="sidebar-account"><div className="account-avatar">{initials}</div><div className="account-copy"><strong title={name}>{name}</strong><span>{user?.role === 'staff' ? 'Administrativo' : 'Administrador'}</span></div></div>
      <button className="logout-button" type="button" onClick={onLogout} title="Sair" aria-label="Sair"><span className="logout-icon" aria-hidden="true">↪</span><span>Sair</span></button>
    </aside>
    </>
  )
}

function WorkspaceTabs({ tabs, activeNav, onNavigate, onCloseTab, onReorderTabs }) {
  const closeAllTabs = useContext(WorkspaceTabsContext)
  const barRef = useRef(null)
  const listRef = useRef(null)
  const leftArrowRef = useRef(null)
  const rightArrowRef = useRef(null)
  const [scrollState, setScrollState] = useState({ overflow: false, left: false, right: false })
  const [draggedTab, setDraggedTab] = useState(null)
  const [currentTime, setCurrentTime] = useState(() => new Date())

  function measureTabs() {
    const list = listRef.current
    if (!list) return
    // Measure the space without arrows so their own width cannot keep overflow enabled.
    const arrowWidth = (leftArrowRef.current?.getBoundingClientRect().width || 0) + (rightArrowRef.current?.getBoundingClientRect().width || 0)
    const next = {
      overflow: list.scrollWidth > list.clientWidth + arrowWidth + 1,
      left: list.scrollLeft > 1,
      right: list.scrollLeft + list.clientWidth < list.scrollWidth - 1,
    }
    setScrollState((previous) => previous.overflow === next.overflow && previous.left === next.left && previous.right === next.right ? previous : next)
  }

  useLayoutEffect(() => {
    let active = true
    const measure = () => { if (active) measureTabs() }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(listRef.current)
    for (const tab of listRef.current.children) observer.observe(tab)
    document.fonts?.ready.then(measure)
    return () => { active = false; observer.disconnect() }
  }, [tabs])

  // On desktop the bar is fixed to the top; it follows the page area, whose width depends on the sidebar.
  useLayoutEffect(() => {
    const bar = barRef.current
    const area = bar.parentElement
    let left = null
    let width = null
    function place() {
      const rect = area.getBoundingClientRect()
      if (rect.left !== left) { left = rect.left; bar.style.setProperty('--workspace-tabs-left', `${left}px`) }
      if (rect.width !== width) { width = rect.width; bar.style.setProperty('--workspace-tabs-width', `${width}px`) }
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(area)
    window.addEventListener('scroll', place, { passive: true })
    window.addEventListener('resize', place)
    return () => { observer.disconnect(); window.removeEventListener('scroll', place); window.removeEventListener('resize', place) }
  }, [])

  useLayoutEffect(() => {
    const list = listRef.current
    const selected = list.querySelector('.workspace-tab--active')
    if (!selected) return
    const viewport = list.getBoundingClientRect()
    const tab = selected.getBoundingClientRect()
    if (tab.left < viewport.left) list.scrollLeft += tab.left - viewport.left
    else if (tab.right > viewport.right) list.scrollLeft += tab.right - viewport.right
    measureTabs()
  }, [tabs, activeNav, scrollState.overflow])

  function scrollTabs(direction) {
    const list = listRef.current
    list.scrollBy({ left: direction * Math.max(120, list.clientWidth * 0.75), behavior: 'auto' })
    measureTabs()
  }

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  function dropTab(targetTab) {
    if (draggedTab && draggedTab !== targetTab) onReorderTabs(draggedTab, targetTab)
    setDraggedTab(null)
  }

  return <div ref={barRef} className="workspace-tabs">
    <span className="mobile-page-title">{pageLabel(activeNav)}</span>
    {scrollState.overflow && <button ref={leftArrowRef} className="workspace-tabs-control" type="button" aria-label="Rolar abas para a esquerda" title="Rolar abas para a esquerda" disabled={!scrollState.left} onClick={() => scrollTabs(-1)}><ChevronLeft size={17} aria-hidden="true" /></button>}
    <div ref={listRef} className="workspace-tabs-list" role="tablist" aria-label="Telas abertas" onScroll={measureTabs}>
      {tabs.map((tab) => <div className={`workspace-tab ${activeNav === tab ? 'workspace-tab--active' : ''} ${draggedTab === tab ? 'workspace-tab--dragging' : ''}`} key={tab} draggable onDragStart={() => setDraggedTab(tab)} onDragOver={(event) => event.preventDefault()} onDrop={() => dropTab(tab)} onDragEnd={() => setDraggedTab(null)}><button type="button" role="tab" aria-selected={activeNav === tab} onClick={() => onNavigate(tab)}>{pageLabel(tab)}</button>{tabs.length > 1 && <button className="workspace-tab-close" type="button" aria-label={`Fechar aba ${pageLabel(tab)}`} onClick={() => onCloseTab(tab)}>×</button>}</div>)}
    </div>
    {scrollState.overflow && <button ref={rightArrowRef} className="workspace-tabs-control" type="button" aria-label="Rolar abas para a direita" title="Rolar abas para a direita" disabled={!scrollState.right} onClick={() => scrollTabs(1)}><ChevronRight size={17} aria-hidden="true" /></button>}
    {tabs.length > 3 && <button className="workspace-tabs-control workspace-tabs-close-all" type="button" aria-label="Fechar todas as abas" title="Fechar todas as abas" onClick={closeAllTabs}><X size={17} aria-hidden="true" /></button>}
    <UpdateCountdown />
    <OutdatedVersionButton />
    <NotificationsButton onOpenAccount={(id) => { sessionStorage.setItem('gmac-payable-open', id); onNavigate('Contas a Pagar'); window.dispatchEvent(new CustomEvent('gmac-payable-open', { detail: id })) }} onOpenReceivable={(id) => { sessionStorage.setItem('gmac-receivable-open', id); onNavigate('Contas a Receber'); window.dispatchEvent(new CustomEvent('gmac-receivable-open', { detail: id })) }} onOpenNotice={(notice) => notice.type === 'system-update' ? (notice.developer ? onNavigate('Desenvolvedor') : undefined) : String(notice.type).startsWith('card-') ? (sessionStorage.setItem('gmac-card-open', JSON.stringify({ cardId: notice.cardId, month: notice.cardInvoice || '' })), onNavigate('Cartões'), window.dispatchEvent(new CustomEvent('gmac-card-open'))) : notice.type === 'note-removed' ? onNavigate('Anotações e Tarefas') : String(notice.type).startsWith('note-') ? (sessionStorage.setItem('gmac-note-open', notice.noteId), onNavigate('Anotações e Tarefas'), window.dispatchEvent(new CustomEvent('gmac-note-open', { detail: notice.noteId }))) : ['ticket-opened', 'ticket-status', 'ticket-comment'].includes(notice.type) ? (sessionStorage.setItem('gmac-ticket-open', notice.ticketId), onNavigate('Ticket'), window.dispatchEvent(new CustomEvent('gmac-ticket-open', { detail: notice.ticketId }))) : String(notice.type).startsWith('proposal-deadline-') ? window.dispatchEvent(new CustomEvent('gmac-offer-open', { detail: notice.offerId })) : ['offer-rejected', 'offer-rejection-updated'].includes(notice.type) ? (sessionStorage.setItem(rejectionOpenKey, notice.offerId), onNavigate('Ofertas e serviços'), window.dispatchEvent(new CustomEvent(rejectionOpenKey, { detail: notice.offerId }))) : notice.type === 'label-approved' ? (sessionStorage.setItem(labelOpenKey, notice.orderCode), onNavigate('Serviços em andamento'), window.dispatchEvent(new CustomEvent(labelOpenKey, { detail: notice.orderCode }))) : notice.type === 'offer-unrejected' ? window.dispatchEvent(new CustomEvent('gmac-offer-open', { detail: notice.offerId })) : notice.type === 'proposal-saved' ? window.dispatchEvent(new CustomEvent('gmac-proposal-open', { detail: notice.offerId })) : notice.type === 'release' ? (sessionStorage.setItem('gmac-release-notes-open', '1'), onNavigate('Configurações'), window.dispatchEvent(new CustomEvent('gmac-release-notes-open'))) : onNavigate(notice.type === 'low-stock' && notice.admin ? 'Estoque Administrativo' : { 'material-request': 'Pedidos', 'low-stock': 'Estoque', 'service-completed': 'Serviços em andamento', 'service-added': 'Serviços em andamento', 'planning-deadline': 'Planejamento', 'planning-holiday': 'Planejamento', 'site-offer': 'Ofertas e serviços', 'open-offer': 'Ofertas e serviços' }[notice.type] || 'Dashboard')} />
    <div className="workspace-tabs-clock" aria-label="Data e hora atual"><strong>{currentTime.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</strong><span>{currentTime.toLocaleDateString('pt-BR')}</span></div>
  </div>
}

function createInventoryCreationLog(item) {
  return {
    id: `creation-${item.id}`,
    type: 'creation',
    date: new Date().toISOString(),
    quantity: Number(item.quantity || 0),
    balance: Number(item.quantity || 0),
    unitPrice: Number(item.unitPrice || 0),
    destination: 'Cadastro inicial',
    order: '—',
  }
}

function normalizeInventory(items) {
  return items.map((item) => {
    const history = Array.isArray(item.history) && item.history.length ? item.history : [createInventoryCreationLog(item)]
    return {
      ...item,
      history: history.map((entry) => ({ ...entry, unitPrice: entry.unitPrice ?? item.unitPrice ?? 0 })),
    }
  })
}

const loadOverviewPayables = (signal) => apiRequest('/api/payables', { signal, cache: 'no-store' })

// The stock lives only in the database; the browser keeps no copy of it.
async function loadOverviewInventory(signal) {
  const response = await fetch('/api/inventory', { signal, headers: { Authorization: `Bearer ${window.sessionStorage.getItem('gmac-admin-token') || ''}` } })
  if (!response.ok) throw new Error('Não foi possível carregar o estoque.')
  const data = await readBody(response)
  if (!Array.isArray(data.items)) throw new Error('Dados de estoque inválidos.')
  // MySQL sends DECIMAL columns as text ("40.00"); the screens work with numbers.
  return { items: normalizeInventory(data.items.map((item) => ({ ...item, quantity: Number(item.quantity), minimum: Number(item.minimum), unitPrice: Number(item.unitPrice) }))) }
}

// `knownSectors`: the sectors already in use, to mark with one touch. A machine can belong to more than one sector.
const machineStatusLabels = { working: 'Em funcionamento', idle: 'Ociosa', maintenance: 'Em manutenção' }
const maintenanceSince = (machine) => machine?.maintenance ? new Date(machine.maintenance.since).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' }) : ''

// Puts a machine in maintenance (with the reason) or releases it; while in maintenance no operator can choose it.
function MachineMaintenanceModal({ machine, onClose, onDone }) {
  useMobileModal(true, '.machine-modal', onClose)
  const releasing = Boolean(machine.maintenance)
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const data = await apiRequest(`/api/machines/${machine.id}/maintenance`, jsonOptions('POST', releasing ? { active: false } : { active: true, reason }))
      onDone(data.item)
    } catch (caught) { setError(caught.message); setBusy(false) }
  }
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
      <div className="machine-modal" role="dialog" aria-modal="true" aria-labelledby="machine-maintenance-title">
        <div className="modal-heading"><div><h2 id="machine-maintenance-title">{releasing ? 'Liberar máquina' : 'Colocar em manutenção'}</h2><p>{upper(machine.name)}</p></div><button type="button" className="modal-close" onClick={onClose} disabled={busy} aria-label="Fechar">×</button></div>
        <form onSubmit={submit}>
          {releasing
            ? <p className="machine-maintenance-note">Em manutenção desde <strong>{maintenanceSince(machine)}</strong>{machine.maintenance.startedBy ? ` por ${machine.maintenance.startedBy}` : ''}.<br />Motivo: {machine.maintenance.reason}<br /><br />Ao liberar, a máquina volta a aparecer para os operadores.</p>
            : <><p className="machine-maintenance-note">Enquanto estiver em manutenção, nenhum operador consegue escolher esta máquina.</p>
              <label>Motivo da manutenção<textarea value={reason} onChange={(event) => setReason(event.target.value)} required minLength={3} maxLength={500} rows={3} placeholder="Ex.: troca do rolamento do cabeçote" /></label></>}
          {error && <p className="workflow-error" role="alert">{error}</p>}
          <div className="modal-actions"><button className="modal-cancel" type="button" onClick={onClose} disabled={busy}>Cancelar</button><button className="modal-save" type="submit" disabled={busy}>{busy ? 'Salvando...' : releasing ? 'Liberar máquina' : 'Colocar em manutenção'}</button></div>
        </form>
      </div>
    </div>
  )
}

function MachineModal({ machine, onClose, onSave }) {
  useMobileModal(true, '.machine-modal', onClose)
  const [draft, setDraft] = useState(machine ? { ...machine, type: machine.type || '', sectors: machine.sectors?.length ? machine.sectors : parseSectors(machine.sector), hourlyRate: machine.hourlyRate ?? '' } : { name: '', type: '', sectors: [], hourlyRate: '', status: 'idle', operator: '—', started: '—', usage: '0h 00min' })
  const [sectorError, setSectorError] = useState('')
  const isEditing = Boolean(machine)
  const update = (field, value) => setDraft((current) => ({ ...current, [field]: value }))
  const chosen = draft.sectors

  function submit(event) {
    event.preventDefault()
    if (!chosen.length) return setSectorError('Marque pelo menos um setor.')
    onSave({ ...draft, name: draft.name.trim(), type: draft.type.trim(), sectors: chosen, sector: chosen.join(', '), hourlyRate: Number(draft.hourlyRate) })
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="machine-modal" role="dialog" aria-modal="true" aria-labelledby="machine-modal-title">
        <div className="modal-heading"><div><h2 id="machine-modal-title">{isEditing ? 'Editar máquina' : 'Adicionar máquina'}</h2><p>Preencha os dados da máquina.</p></div><button type="button" className="modal-close" onClick={onClose} aria-label="Fechar">×</button></div>
        <form onSubmit={submit}>
          <label>Nome da máquina<input className="upper-input" value={draft.name} onChange={(event) => update('name', event.target.value)} required /></label>
          <label>Tipo<input value={draft.type} onChange={(event) => update('type', event.target.value)} placeholder="Opcional" /></label>
          <SectorPicker value={chosen} onChange={(sectors) => { setSectorError(''); update('sectors', sectors) }} error={sectorError} />
          <label>Valor da hora (R$)<input type="number" min="0" step="0.01" value={draft.hourlyRate} onChange={(event) => update('hourlyRate', event.target.value)} required /></label>
          <label>Status atual<input value={machineStatusLabels[machine?.status] || 'Ociosa'} readOnly /></label>
          <div className="modal-actions"><button className="modal-cancel" type="button" onClick={onClose}>Cancelar</button><button className="modal-save" type="submit">Salvar máquina</button></div>
        </form>
      </div>
    </div>
  )
}

const machineColumns = [
  { key: 'name', label: 'Máquina', value: (machine) => machine.name },
  { key: 'type', label: 'Tipo', value: (machine) => machine.type },
  { key: 'sector', label: 'Setor', value: (machine) => machine.sector },
  { key: 'hourlyRate', label: 'Valor/hora', value: (machine) => Number(machine.hourlyRate) || 0, numeric: true },
  { key: 'status', label: 'Status', value: (machine) => machineStatusLabels[machine.status] || 'Ociosa' },
  { key: 'operator', label: 'Operador atual', value: (machine) => machine.operator === '\u2014' ? null : machine.operator },
  { key: 'started', label: 'Início de uso', value: (machine) => machine.started === '\u2014' ? null : machine.started, numeric: true },
  { key: 'usage', label: <>Tempo de uso <br />Total hoje</>, value: (machine) => machine.usageMs || 0, numeric: true },
]
function Machines({ collapsed, onToggle, activeNav, onNavigate, onLogout, tabs, onCloseTab, onReorderTabs, onSelectOrder }) {
  const [machines, setMachines] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [filter, setFilter] = useSavedState('machines', 'filter', 'all')
  const [search, setSearch] = useSavedState('machines', 'search', '')
  const [modalMachine, setModalMachine] = useState(undefined)
  const [infoMachine, setInfoMachine] = useState(null)
  // The painel de análise of one machine, opened by its name (2026-12-23).
  const analysis = useResourceAnalysis('machines')
  const [maintenanceMachine, setMaintenanceMachine] = useState(null)
  const [machineError, setMachineError] = useState('')
  const [idleEmployees, setIdleEmployees] = useState(null)
  useEffect(() => {
    let active = true, pending = false
    const controller = new AbortController()
    async function refresh() {
      if (pending) return
      pending = true
      try {
        // Idle employees help to decide who takes a stopped machine; their list failing does not hide the machines.
        const [data, idle] = await Promise.all([apiRequest('/api/machines', { signal: controller.signal, cache: 'no-store' }), apiRequest('/api/operations/idle-employees', { signal: controller.signal, cache: 'no-store' }).catch(() => null)])
        if (!active) return
        if (idle) setIdleEmployees(idle.items)
        setMachines(data.items)
        setSelectedId((current) => data.items.some((item) => item.id === current) ? current : data.items[0]?.id ?? null)
        setMachineError('')
      } catch (error) { if (active) setMachineError(error.message) }
      finally { pending = false }
    }
    const resume = () => { if (document.visibilityState !== 'hidden') refresh() }
    refresh()
    const stopPolling = pollWhileVisible(refresh, 10000)
    window.addEventListener('focus', resume)
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      active = false
      controller.abort()
      stopPolling()
      window.removeEventListener('focus', resume)
      window.removeEventListener('online', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [])
  const filteredMachines = machines.filter((machine) => {
    const matchesFilter = filter === 'all' || machine.status === filter
    const query = search.toLowerCase()
    return matchesFilter && (!query || `${machine.name} ${machine.type} ${machine.sector} ${machine.operator}`.toLowerCase().includes(query))
  })
  const machineList = useTableSort(filteredMachines, machineColumns, null, 'machines')
  const workingCount = machines.filter((machine) => machine.status === 'working').length
  const idleCount = machines.filter((machine) => machine.status === 'idle').length
  const maintenanceCount = machines.filter((machine) => machine.status === 'maintenance').length
  // Machines used earlier today stay listed after they stop; the dot shows whether they are running now.
  const usedToday = machines.filter((machine) => machine.status === 'working' || machine.usageMs > 0).sort((a, b) => (b.usageMs || 0) - (a.usageMs || 0))
  const selectedMachine = machines.find((machine) => machine.id === selectedId)
  const percentage = (count) => machines.length ? `${((count / machines.length) * 100).toFixed(1).replace('.', ',')}%` : '0,0%'

  async function saveMachine(machine) {
    try {
      const data = await apiRequest(machine.id != null ? `/api/machines/${machine.id}` : '/api/machines', jsonOptions(machine.id != null ? 'PUT' : 'POST', machine))
      setMachines((current) => machine.id != null ? current.map((item) => String(item.id) === String(machine.id) ? { ...data.item, status: item.status, operator: item.operator, started: item.started, usage: item.usage, idle: item.idle } : item) : [...current, data.item])
      setSelectedId(data.item.id)
      setMachineError('')
      setModalMachine(undefined)
      const snapshot = await apiRequest('/api/machines', { cache: 'no-store' })
      setMachines(snapshot.items)
    } catch (error) { setMachineError(error.message) }
  }

  async function maintenanceChanged() {
    setMaintenanceMachine(null)
    setMachineError('')
    try { setMachines((await apiRequest('/api/machines', { cache: 'no-store' })).items) } catch (error) { setMachineError(error.message) }
  }

  async function removeSelected(machine = selectedMachine) {
    if (!machine || !window.confirm(`Remover a máquina "${machine.name}"?`)) return
    try { await apiRequest(`/api/machines/${machine.id}`, { method: 'DELETE' }); setMachines((current) => current.filter((item) => item.id !== machine.id)); setSelectedId(null); setMachineError('') } catch (error) { setMachineError(error.message) }
  }

  if (analysis.view.id != null) return <div className="dashboard-shell machines-shell">
    <Sidebar collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} />
    <main className="machines-main">
      <WorkspaceTabs tabs={tabs} activeNav={activeNav} onNavigate={onNavigate} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} />
      <ResourceAnalysis key={analysis.view.id} kind="machine" view={analysis.view} onChange={analysis.change} onOpen={analysis.open} onBack={analysis.close} onSelectOrder={onSelectOrder} />
    </main>
  </div>
  return (
    <div className="dashboard-shell machines-shell">
      <Sidebar collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} />
      <main className="machines-main">
        <WorkspaceTabs tabs={tabs} activeNav={activeNav} onNavigate={onNavigate} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} />
        {machineError && <p className="workflow-error" role="alert">{machineError}</p>}
        <div className="machines-header"><div><h1>Máquinas</h1><p>Gerencie o parque de máquinas, disponibilidade e utilização em tempo real.</p></div><div className="machines-header-actions"><div className="machine-search"><Icon name="search" /><input placeholder="Buscar máquina, setor ou operador..." value={search} onChange={(event) => setSearch(event.target.value)} /></div></div></div>
        <div className="machine-toolbar"><div className="machine-filters"><button className={`machine-filter ${filter === 'all' ? 'machine-filter--selected' : ''}`} type="button" onClick={() => setFilter('all')}>Todas</button><button className={`machine-filter ${filter === 'working' ? 'machine-filter--selected' : ''}`} type="button" onClick={() => setFilter('working')}><span className="status-dot status-dot--green" />Em funcionamento</button><button className={`machine-filter ${filter === 'idle' ? 'machine-filter--selected' : ''}`} type="button" onClick={() => setFilter('idle')}><span className="status-dot status-dot--gray" />Ociosas</button><button className={`machine-filter ${filter === 'maintenance' ? 'machine-filter--selected' : ''}`} type="button" onClick={() => setFilter('maintenance')}><span className="status-dot status-dot--amber" />Em manutenção</button></div><div className="machine-actions"><button className="machine-action machine-action--primary" type="button" onClick={() => setModalMachine(null)}><Icon name="plus" />Adicionar máquina</button></div></div>
        <div className="machine-metrics"><div className="machine-metric"><span className="metric-icon metric-icon--blue"><Icon name="machines" /></span><div><span>Máquinas totais</span><strong>{machines.length}</strong><small>Parque de máquinas</small></div></div><div className="machine-metric"><span className="metric-icon metric-icon--green">▷</span><div><span>Em funcionamento</span><strong>{workingCount}</strong><small>{percentage(workingCount)} do total</small></div></div><div className="machine-metric"><span className="metric-icon metric-icon--blue">Ⅱ</span><div><span>Ociosas</span><strong>{idleCount}</strong><small>{percentage(idleCount)} do total</small></div></div><div className="machine-metric"><span className="metric-icon metric-icon--amber"><Wrench size={22} aria-hidden="true" /></span><div><span>Em manutenção</span><strong>{maintenanceCount}</strong><small>{percentage(maintenanceCount)} do total</small></div></div></div>
        <section className="machine-list-card"><h2>Lista de máquinas</h2><div className="machine-table-scroll"><div className="machine-table"><div className="machine-row machine-row--header">{machineColumns.map((column) => <SortHeader key={column.key} as="span" column={column} list={machineList} />)}<span>Ações</span></div>{machineList.rows.map((machine) => <div className={`machine-row ${selectedId === machine.id ? 'machine-row--selected' : ''}`} key={machine.id} onClick={() => setSelectedId(machine.id)}><div className="machine-name"><Icon name="machines" /><button type="button" className="resource-name-button" title="Abrir painel de análise" onClick={(event) => { event.stopPropagation(); analysis.open(machine.id) }}>{upper(machine.name)}</button></div><span>{machine.type}</span><span>{machine.sector}</span><span>{currency(machine.hourlyRate)}</span><span><span className={`machine-status machine-status--${machine.status}`} title={machine.maintenance ? `Desde ${maintenanceSince(machine)} · ${machine.maintenance.reason}` : undefined}><i />{machineStatusLabels[machine.status] || 'Ociosa'}</span></span><span>{machine.operator}</span><span>{machine.started}</span><span>{machine.usage}</span><div className="row-actions"><button type="button" title="Informações de uso" onClick={(event) => { event.stopPropagation(); event.currentTarget.focus({ preventScroll: true }); setInfoMachine(machine) }} aria-label={`Ver informações de ${machine.name}`}><Info size={18} aria-hidden="true" /></button><button type="button" onClick={(event) => { event.stopPropagation(); setModalMachine(machine) }} aria-label={`Editar ${machine.name}`}><Icon name="edit" /></button><button type="button" disabled={machine.status === 'working'} title={machine.maintenance ? 'Liberar máquina' : machine.status === 'working' ? 'Pause o trabalho antes da manutenção' : 'Colocar em manutenção'} onClick={(event) => { event.stopPropagation(); setSelectedId(machine.id); setMaintenanceMachine(machine) }} aria-label={`${machine.maintenance ? 'Liberar' : 'Manutenção de'} ${machine.name}`}><Wrench size={18} aria-hidden="true" /></button><button className="row-delete" type="button" onClick={(event) => { event.stopPropagation(); removeSelected(machine) }} aria-label={`Remover ${machine.name}`}><Icon name="trash" /></button></div></div>)}</div></div></section>
        <div className="machine-summary-grid"><section className="machine-summary-card availability-card"><h2>Visão de disponibilidade</h2><div className="availability-content"><div className="availability-donut" style={{ '--working-share': `${machines.length ? (workingCount / machines.length) * 100 : 0}%` }}><strong>{machines.length}</strong><span>máquinas</span></div><div className="availability-legend"><div><i className="dot-green" />Em funcionamento <strong>{workingCount}</strong><span>{percentage(workingCount)}</span></div><div><i className="dot-gray" />Ociosas <strong>{idleCount}</strong><span>{percentage(idleCount)}</span></div>{maintenanceCount > 0 && <div><i className="dot-amber" />Em manutenção <strong>{maintenanceCount}</strong><span>{percentage(maintenanceCount)}</span></div>}</div></div></section><section className="machine-summary-card"><h2>Tempo de uso (hoje)</h2>{usedToday.map((machine) => <div className="usage-line" key={machine.id}><i className={machine.status === 'working' ? 'dot-green' : 'dot-gray'} title={machine.status === 'working' ? 'Em funcionamento' : 'Parada agora'} /><span>{upper(machine.name)}</span><strong>{machine.usage}</strong></div>)}{!usedToday.length && <p className="usage-empty">Nenhuma máquina foi usada hoje.</p>}</section><section className="machine-summary-card"><h2>Máquinas ociosas (hoje)</h2>{idleCount > 0 && <div className="usage-scroll" role="region" aria-label="Máquinas ociosas (hoje)" tabIndex={0}>{machines.filter((machine) => machine.status === 'idle').map((machine) => <div className="usage-line" key={machine.id}><i className="dot-gray" /><span>{upper(machine.name)}</span><strong>{machine.idle}</strong></div>)}</div>}{machines.length > 0 && !idleCount && <p className="usage-empty">Todas as máquinas estão em funcionamento.</p>}</section></div>
        {idleEmployees && <section className="machine-summary-card idle-employees-card" aria-labelledby="idle-employees-title"><h2 id="idle-employees-title">Funcionários ociosos (agora) <span>{idleEmployees.length}</span></h2>{idleEmployees.length ? <ul>{idleEmployees.map((person) => <li className="usage-line" key={person.id}><i className="dot-gray" /><span>{person.name}</span><small>{person.idleSince ? `Parado desde ${new Date(person.idleSince).toLocaleTimeString('pt-BR', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit' })}${person.reason ? ` · ${person.reason}` : ''}${person.orderCode ? ` · ${person.orderCode}` : ''}` : 'Sem trabalho hoje'}</small></li>)}</ul> : <p className="usage-empty">Todos os operadores estão trabalhando em alguma OS.</p>}</section>}
        <MachineUsageBI request={loadMachineUsage} machines={machines} />
      </main>
      {modalMachine !== undefined && <MachineModal machine={modalMachine == null ? modalMachine : machines.find((machine) => machine.id === modalMachine.id) || modalMachine} onClose={() => setModalMachine(undefined)} onSave={saveMachine} />}
      {infoMachine && <ResourceInfoModal kind="machine" record={infoMachine} onOpenAnalysis={() => { setInfoMachine(null); analysis.open(infoMachine.id) }} onSelectOrder={onSelectOrder} onClose={() => setInfoMachine(null)} />}
      {maintenanceMachine && <MachineMaintenanceModal machine={maintenanceMachine} onClose={() => setMaintenanceMachine(null)} onDone={maintenanceChanged} />}
    </div>
  )
}

// Purchase to offer to the financial module once the material is in stock ("Adicionar material"); only an administrator can
// post it. Its account is linked to the movement saved (`ref`), which becomes the entry of the stock.
function stockPurchase(item, kind, movementId) {
  const quantity = purchasedQuantity(item)
  return quantity > 0 && window.sessionStorage.getItem('gmac-admin-token') ? { ref: movementId ? `${kind}:${movementId}` : null, name: item.name, unit: materialUnit(item.unit), quantity, unitPrice: item.unitPrice } : null
}

const entryNotice = (entry) => `Entrada ${entry.id} salva${entry.accounts.length ? ` com a conta ${entry.accounts[0].id}${entry.accounts.length > 1 ? ` e mais ${entry.accounts.length - 1}` : ''}` : ' sem conta'}.`

async function saveAdminMaterial(item) {
  if (item.id && Number(item.stockEntryQuantity) > 0) return apiRequest(`/api/admin-inventory/${item.id}/movements`, jsonOptions('POST', { type: 'entry', quantity: Number(item.stockEntryQuantity), unitPrice: Number(item.unitPrice) }))
  const body = { name: item.name, unit: materialUnit(item.unit), minimum: item.minimum, unitPrice: item.unitPrice, icon: item.icon || adminMaterialIcons[0].key, photo: item.photo || null, ...(!item.id ? { quantity: item.quantity } : {}) }
  return apiRequest(item.id ? `/api/admin-inventory/${item.id}` : '/api/admin-inventory', jsonOptions(item.id ? 'PATCH' : 'POST', body))
}

// The two stocks share one screen: the factory stock and the Estoque Administrativo (office, cleaning and pantry supplies,
// with its own icons). Both have "Dar baixa" for what is used (the factory stock since 2026-12-30); what goes to an OS
// leaves in Separado.
const stockKinds = {
  factory: { api: '/api/inventory', title: 'Estoque', kicker: 'Controle de materiais', text: 'Materiais disponíveis para os serviços e as propostas. O que já foi separado para uma OS fica em Separado.', iconSet: materialIcons, unit: 'kg', exitExample: 'Ex.: Manutenção da ponte rolante, produção, Maria', load: () => loadOverviewInventory(), save: (item) => saveInventoryMaterial(item) },
  admin: { api: '/api/admin-inventory', title: 'Estoque Administrativo', kicker: 'Materiais do escritório', text: 'Papel, canetas, limpeza e copa: registre as entradas e dê baixa no que for usado.', iconSet: adminMaterialIcons, unit: 'un', exitExample: 'Ex.: Recepção, banheiro da produção, Maria', load: () => apiRequest('/api/admin-inventory'), save: saveAdminMaterial },
}

async function saveInventoryMaterial(item) {
  if (item.id && Number(item.stockEntryQuantity) > 0) return apiRequest(`/api/inventory/${item.id}/movements`, jsonOptions('POST', { type: 'entry', quantityKg: Number(item.stockEntryQuantity), unitPrice: Number(item.unitPrice), destination: 'Entrada de estoque' }))
  const body = { name: item.name, unit: materialUnit(item.unit), minimum: item.minimum, unitPrice: item.unitPrice, icon: item.icon || 'sheet', photo: item.photo || null, ...(!item.id ? { quantity: item.quantity } : {}) }
  return apiRequest(item.id ? `/api/inventory/${item.id}` : '/api/inventory', jsonOptions(item.id ? 'PATCH' : 'POST', body))
}

const inventoryColumns = [
  { key: 'name', label: 'Material', value: (item) => item.name },
  { key: 'quantity', label: 'Disponível', value: (item) => Number(item.quantity), numeric: true },
  { key: 'minimum', label: 'Estoque mínimo', value: (item) => Number(item.minimum), numeric: true },
  { key: 'unitPrice', label: 'Valor unitário', value: (item) => Number(item.unitPrice), numeric: true },
  { key: 'status', label: 'Status', value: (item) => Number(item.quantity) <= Number(item.minimum) ? 0 : 1 },
]
function InventoryScreen({ kind = 'factory', canLink = false, collapsed, onToggle, activeNav, onNavigate, onLogout, tabs, onCloseTab, onReorderTabs, onSelectOrder }) {
  const stock = stockKinds[kind]
  // Categorias (2026-12-05): each stock's own list, managed by "Categorias" (server/stockCategories.js).
  const [categories, , applyCategories] = useStockCategories(kind, stock.iconSet)
  const [managingCategories, setManagingCategories] = useState(false)
  const [items, setItems] = useState([])
  const [search, setSearch] = useSavedState(`inventory-${kind}`, 'search', '')
  const [iconFilter, setIconFilter] = useSavedState(`inventory-${kind}`, 'icon', '')
  const [exitItem, setExitItem] = useState(null)
  const [modalItem, setModalItem] = useState(undefined)
  const [historyItem, setHistoryItem] = useState(null)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [savingInventory, setSavingInventory] = useState(false)
  const [purchase, setPurchase] = useState(null)
  // "Adicionar material" is the only button (2026-12-04): it opens "Dar entrada" (the whole purchase, with its account).
  // Each entry is seen in the history of its material.
  const [entering, setEntering] = useState(false), [notice, setNotice] = useState('')
  useEffect(() => { if (!notice) return undefined; const timer = window.setTimeout(() => setNotice(''), 5000); return () => window.clearTimeout(timer) }, [notice])
  const reload = async () => setItems((await stock.load()).items)
  const filteredItems = items.filter((item) => item.name.toLowerCase().includes(search.trim().toLowerCase()) && (!iconFilter || iconIn(categories, item.icon).key === iconFilter))
  const inventoryList = useTableSort(filteredItems, inventoryColumns, null, `inventory-${kind}`)
  // Kilos, metres and units are added up apart: their sum would mean nothing.
  const totals = materialUnits.map(([unit]) => [unit, items.filter((item) => materialUnit(item.unit) === unit).reduce((total, item) => total + Number(item.quantity || 0), 0)]).filter(([unit, total]) => unit === stock.unit || total > 0)
  const lowStock = items.filter((item) => Number(item.quantity) <= Number(item.minimum)).length

  useEffect(() => {
    let active = true
    const refresh = () => stock.load()
      .then((payload) => {
        if (!active || !Array.isArray(payload.items)) return
        setItems(payload.items)
        setLoaded(true)
        setError('')
      })
      .catch((failure) => { if (active) setError(failure.message) })
    refresh()
    const stopPolling = pollWhileVisible(refresh, 10000)
    return () => { active = false; stopPolling() }
  }, [])

  async function saveItem(item) {
    if (savingInventory || !loaded) return
    setSavingInventory(true)
    setError('')
    try {
      const saved = await stock.save(item)
      setModalItem(undefined)
      setPurchase(stockPurchase(item, kind, saved?.movementId))
      setItems((await stock.load()).items)
    } catch (failure) { setError(failure.message) }
    finally { setSavingInventory(false) }
  }

  async function removeItem(item) {
    if (savingInventory || !loaded) return
    if (!window.confirm(`Remover ${item.name} do estoque?`)) return
    setSavingInventory(true)
    try {
      await apiRequest(`${stock.api}/${item.id}`, { method: 'DELETE' })
      const result = await stock.load()
      setItems(result.items)
      setError('')
    } catch (failure) { setError(failure.message) }
    finally { setSavingInventory(false) }
  }

  // The "baixa": what was used leaves the balance, with who took it. The factory route reads the quantity in `quantityKg`.
  async function saveExit(movement) {
    if (savingInventory) return
    setSavingInventory(true)
    setError('')
    try {
      await apiRequest(`${stock.api}/${exitItem.id}/movements`, jsonOptions('POST', { type: 'exit', ...movement, quantityKg: movement.quantity }))
      setExitItem(null)
      setItems((await stock.load()).items)
    } catch (failure) { setError(failure.message) }
    finally { setSavingInventory(false) }
  }

  async function openHistory(item) {
    setHistoryItem(item)
    try {
      const response = await fetch(`${stock.api}/${item.id}/history`, { headers: { Authorization: `Bearer ${window.sessionStorage.getItem('gmac-admin-token') || ''}` } })
      if (!response.ok) return
      const payload = await response.json()
      if (Array.isArray(payload.history) && payload.history.length) setHistoryItem({ ...item, history: payload.history })
    } catch {
      // Without the answer, the modal keeps the history that came with the material list.
    }
  }

  return (
    <div className={`dashboard-shell inventory-shell inventory-shell--${kind}`}>
      <Sidebar collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} />
      <main className="inventory-main">
        <WorkspaceTabs tabs={tabs} activeNav={activeNav} onNavigate={onNavigate} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} />
        <div className="inventory-header"><div><span className="inventory-kicker">{stock.kicker}</span><h1>{stock.title}</h1><p>{stock.text}</p></div><div className="inventory-header-actions"><button className="inventory-add-button inventory-add-button--outline" type="button" aria-haspopup="dialog" onClick={() => setManagingCategories(true)}><LayoutGrid size={17} aria-hidden="true" />Categorias</button><button className="inventory-add-button" type="button" onClick={() => setEntering(true)}><Icon name="plus" />Adicionar material</button></div></div>
        <div className="inventory-metrics"><div><span className="inventory-metric-icon">▰</span><div><small>Materiais cadastrados</small><strong>{items.length}</strong></div></div><div><span className="inventory-metric-icon inventory-metric-icon--green">▣</span><div><small>Quantidade total</small><strong>{totals.map(([unit, total]) => formatQuantity(total, unit)).join(' · ')}</strong></div></div><div><span className="inventory-metric-icon inventory-metric-icon--orange">!</span><div><small>Estoque baixo</small><strong>{lowStock}</strong></div></div></div>
        <section className="inventory-card"><div className="inventory-toolbar"><h2>Materiais em estoque</h2><label className="inventory-search"><Icon name="search" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar material..." /></label></div><MaterialIconFilter iconSet={categories} items={items} value={iconFilter} onChange={setIconFilter} /><div className="inventory-table-scroll"><div className="inventory-table"><div className="inventory-row inventory-row--header">{inventoryColumns.map((column) => <SortHeader key={column.key} as="span" column={column} list={inventoryList} />)}<span>Ações</span></div>{inventoryList.rows.map((item) => <div className="inventory-row" key={item.id}><div className="inventory-material-name"><MaterialVisual {...item} iconSet={categories} /><strong>{upper(item.name)}</strong></div><strong>{formatQuantity(item.quantity, item.unit)}{item.separated > 0 && <small className="inventory-separated">Separado: {formatQuantity(item.separated, item.unit)}</small>}</strong><span>{formatQuantity(item.minimum, item.unit)}</span><span>{Number(item.unitPrice).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/{materialUnit(item.unit)}</span><span className={`inventory-status inventory-status--${Number(item.quantity) <= Number(item.minimum) ? 'low' : 'available'}`}>{Number(item.quantity) <= Number(item.minimum) ? 'Estoque baixo' : 'Disponível'}</span><div className="inventory-row-actions"><button className="inventory-exit" type="button" disabled={Number(item.quantity) <= 0} onClick={() => { setError(''); setExitItem(item) }} aria-label={`Dar baixa em ${item.name}`} title="Dar baixa"><PackageMinus className="icon" aria-hidden="true" /></button><button className="inventory-info" type="button" onClick={() => openHistory(item)} aria-label={`Ver histórico de ${item.name}`}><Icon name="info" /></button><button type="button" onClick={() => setModalItem(item)} aria-label={`Editar ${item.name}`}><Icon name="edit" /></button><button className="inventory-delete" type="button" onClick={() => removeItem(item)} aria-label={`Remover ${item.name}`}><Icon name="trash" /></button></div></div>)}</div></div>{filteredItems.length === 0 && <div className="inventory-empty">Nenhum material encontrado.</div>}</section>
        {error && modalItem === undefined && !exitItem && <p role="alert" className="workflow-error">{error}</p>}
      </main>
      {exitItem && <InventoryExitModal kicker={stock.title} example={stock.exitExample} item={exitItem} iconSet={categories} saving={savingInventory} error={error} onClose={() => { if (!savingInventory) { setExitItem(null); setError('') } }} onSave={saveExit} />}
      {modalItem !== undefined && <InventoryModal kicker={stock.title} iconSet={categories} defaultUnit={stock.unit} item={modalItem} inventoryItems={items} saving={savingInventory || !loaded} error={error} onClose={() => { if (!savingInventory) setModalItem(undefined) }} onSave={saveItem} />}
      {historyItem && <InventoryHistoryModal kind={kind} item={historyItem} onClose={() => setHistoryItem(null)} onSelectOrder={(code) => { setHistoryItem(null); onSelectOrder(code) }} onChanged={async () => { const result = await stock.load(); setItems(result.items); setHistoryItem(result.items.find((entry) => entry.id === historyItem.id) || null) }} />}
      {purchase && <StockPurchaseFinance purchase={purchase} canLink={canLink} onClose={() => setPurchase(null)} />}
      {entering && <StockEntryModal stock={kind} onClose={() => setEntering(false)} onSaved={async (entry) => { setEntering(false); setNotice(entryNotice(entry)); await reload().catch((failure) => setError(failure.message)) }} />}
      {managingCategories && <StockCategoriesModal stock={kind} onClose={() => setManagingCategories(false)} onChanged={async (result) => { applyCategories(result); await reload().catch((failure) => setError(failure.message)) }} />}
      {notice && <p className="app-toast" role="status"><CircleCheck size={16} aria-hidden="true" />{notice}</p>}
    </div>
  )
}

function InventoryHistoryModal({ kind = 'factory', item, onClose, onSelectOrder, onChanged }) {
  useMobileModal(true, '.inventory-history-modal', onClose)
  const history = [...(item.history || [])].sort((left, right) => new Date(right.date) - new Date(left.date))
  const formatDate = (value) => {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
  }
  const movementLabel = { creation: 'Criação do material', entry: 'Entrada de material', exit: 'Saída de material' }
  // In the factory stock only a "baixa" typed on the screen has a name: the other exits are of an OS or of an undone entry.
  const writtenOff = (entry) => entry.type === 'exit' && (kind === 'admin' || Boolean(entry.userName))
  // Each entry of this material shows its account, or Vincular while it has none; "Ver entrada" opens it (note, files,
  // Desfazer entrada).
  const [entries, setEntries] = useState(null), [linking, setLinking] = useState(null), [viewing, setViewing] = useState(null)
  const viewed = viewing && entries?.items.find((entry) => entry.ref === viewing)
  const loadEntries = () => loadStockEntries(kind, item.id).then(setEntries).catch(() => {})
  useEffect(() => { let active = true; loadStockEntries(kind, item.id).then((result) => { if (active) setEntries(result) }).catch(() => {}); return () => { active = false } }, [kind, item.id])
  const entryOf = (movement) => movement.type === 'exit' ? null : entries?.items.find((entry) => entry.lines.some((line) => line.stock === kind && Number(line.movementId) === Number(movement.id)))

  return <div className="modal-backdrop inventory-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><section className="inventory-history-modal" role="dialog" aria-modal="true" aria-labelledby="inventory-history-title" onMouseDown={(event) => event.stopPropagation()}><button className="inventory-modal-close" type="button" onClick={onClose} aria-label="Fechar">×</button><span className="inventory-kicker">Rastreabilidade do estoque</span><h2 id="inventory-history-title">Histórico do material</h2><div className="inventory-history-summary"><div><small>Material</small><strong>{upper(item.name)}</strong></div><div><small>Saldo atual</small><strong>{formatQuantity(item.quantity, item.unit)}</strong></div></div><div className="inventory-history-heading"><h3>Movimentações registradas</h3><span>{history.length} {history.length === 1 ? 'registro' : 'registros'}</span></div><div className="inventory-history-table"><div className="inventory-history-row inventory-history-row--header"><span>Data</span><span>Movimentação</span><span>Quantidade</span><span>{unitPriceLabel(item.unit)}</span><span>Saldo após movimento</span><span>Destino / OS</span></div>{history.map((entry) => { const account = entryOf(entry); return <div className="inventory-history-row" key={entry.id}><span>{formatDate(entry.date)}</span><strong className={`inventory-history-type inventory-history-type--${entry.type}`}>{writtenOff(entry) ? 'Baixa de material' : movementLabel[entry.type] || 'Movimentação'}</strong><span className={entry.type === 'exit' ? 'inventory-history-quantity--exit' : 'inventory-history-quantity--entry'}>{entry.type === 'exit' ? '−' : '+'}{formatQuantity(entry.quantity, item.unit)}</span><strong className="inventory-history-price">{Number(entry.unitPrice || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/{materialUnit(item.unit)}</strong><span>{formatQuantity(entry.balance, item.unit)}</span><span>{entry.destination || '—'}{entry.notes && (kind === 'admin' || writtenOff(entry)) ? <small className="inventory-history-by">{entry.notes}</small> : null}{entry.userName ? <small className="inventory-history-by">por {entry.userName}</small> : null}{entry.order && entry.order !== '—' ? <button className="inventory-history-order-link" type="button" onClick={() => onSelectOrder(entry.order)}>{entry.order}</button> : null}{account && <span className="inventory-history-account"><StockEntryBadge entry={account} />{account.id && <button className="inventory-history-link" type="button" onClick={() => setViewing(account.ref)}><Eye aria-hidden="true" />Ver entrada</button>}{canLinkEntry(account) && <button className="inventory-history-link" type="button" onClick={() => setLinking(account)}><Link2 aria-hidden="true" />Vincular</button>}</span>}</span></div> })}</div><p className="inventory-history-note">O valor exibido é o preço unitário praticado em cada movimentação. O saldo atual usa o preço médio ponderado.</p></section>{viewed && <EntryDetails entry={viewed} canManage={entries.canManage} onClose={() => setViewing(null)} onLink={() => setLinking(viewed)} onChanged={async () => { await loadEntries(); await onChanged?.() }} />}{linking && <StockPurchaseFinance entry={linking} canLink={entries?.canManage} onClose={() => setLinking(null)} onSaved={loadEntries} />}</div>
}

function InventoryModal({ item, inventoryItems = [], initialExistingId = null, saving = false, error = '', onClose, onSave, kicker = 'Estoque', iconSet = materialIcons, defaultUnit = 'kg' }) {
  const isEditing = Boolean(item?.id)
  const [processingPhoto, setProcessingPhoto] = useState(false)
  const busy = saving || processingPhoto
  useMobileModal(true, '.inventory-modal', () => { if (!busy) onClose() })
  const [form, setForm] = useState(item ? { ...item, unit: materialUnit(item.unit) } : { name: '', unit: defaultUnit, icon: iconSet[0].key, quantity: '', minimum: '', unitPrice: '' })
  const [nameSuggestionsOpen, setNameSuggestionsOpen] = useState(false)
  const [selectedExistingId, setSelectedExistingId] = useState(initialExistingId)
  const update = (field, value) => setForm((current) => ({ ...current, [field]: value }))
  const isStockEntry = !isEditing && selectedExistingId !== null
  const selectedExistingMaterial = inventoryItems.find((material) => material.id === selectedExistingId)
  // A stock entry is in the unit of the material; the unit of a registered material changes only with its balance at zero.
  const unit = materialUnit(isStockEntry ? selectedExistingMaterial?.unit : form.unit), unitLocked = isEditing && Number(item.quantity) !== 0
  const step = quantityStep(unit)
  const entryQuantity = Number(form.quantity) || 0
  const entryUnitPrice = Number(form.unitPrice) || 0
  const currentQuantity = Number(selectedExistingMaterial?.quantity || 0)
  const currentUnitPrice = Number(selectedExistingMaterial?.unitPrice || 0)
  const projectedUnitPrice = currentQuantity + entryQuantity > 0
    ? ((currentQuantity * currentUnitPrice) + (entryQuantity * entryUnitPrice)) / (currentQuantity + entryQuantity)
    : 0
  const matchingMaterials = inventoryItems.filter((material) => {
    if (item && material.id === item.id) return false
    const query = form.name.trim().toLowerCase()
    return !query || material.name.toLowerCase().includes(query)
  })

  function selectExistingMaterial(material) {
    setSelectedExistingId(material.id)
    setForm((current) => ({ ...current, name: material.name, quantity: '', unitPrice: material.unitPrice }))
    setNameSuggestionsOpen(false)
  }
  function submit(event) {
    event.preventDefault()
    if (busy) return
    if (isStockEntry) {
      const entryQuantity = Number(form.quantity) || 0
      if (entryQuantity <= 0) return
      onSave({ ...form, id: selectedExistingId, unit, stockEntryQuantity: entryQuantity, minimum: 0, unitPrice: Number(form.unitPrice) || 0 })
      return
    }
    onSave({ ...form, unit, quantity: isEditing ? Number(item.quantity) || 0 : Number(form.quantity) || 0, minimum: Number(form.minimum) || 0, unitPrice: Number(form.unitPrice) || 0 })
  }

  return <div className="modal-backdrop inventory-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <section className="inventory-modal" role="dialog" aria-modal="true" aria-labelledby="inventory-modal-title" aria-busy={busy} onMouseDown={(event) => event.stopPropagation()}>
      <button className="inventory-modal-close" type="button" onClick={onClose} disabled={busy} aria-label="Fechar">×</button>
      <span className="inventory-kicker">{kicker}</span><h2 id="inventory-modal-title">{isEditing ? 'Editar material' : 'Adicionar material'}</h2>
      {error && <p role="alert" className="workflow-error">{error}</p>}
      <form onSubmit={submit}>
        {!isStockEntry && <MaterialAppearance iconSet={iconSet} value={form} disabled={saving} processing={processingPhoto} onProcessing={setProcessingPhoto} onChange={(appearance) => setForm((current) => ({ ...current, ...appearance }))} />}
        <label>Nome do material *<div className="material-autocomplete"><div className="material-autocomplete-input"><input className="upper-input" value={form.name} onFocus={() => setNameSuggestionsOpen(true)} onBlur={() => setTimeout(() => setNameSuggestionsOpen(false), 120)} onChange={(event) => { update('name', event.target.value); setSelectedExistingId(null); setNameSuggestionsOpen(true) }} placeholder="Digite para buscar no estoque" required /><span>⌄</span></div>{nameSuggestionsOpen && <div className="material-suggestions">{matchingMaterials.length > 0 ? matchingMaterials.map((material) => <button type="button" key={material.id} onMouseDown={(event) => event.preventDefault()} onClick={() => selectExistingMaterial(material)}><strong>{upper(material.name)}</strong></button>) : <div className="material-suggestion-empty"><strong>Novo material</strong><span>Preencha os dados para cadastrar um novo material.</span></div>}</div>}</div></label>
        {!isStockEntry && <fieldset className="inventory-unit-field" disabled={unitLocked || saving}><legend>Unidade de medida</legend><div>{materialUnits.map(([key, label]) => <label key={key}><input type="radio" name="inventory-unit" checked={unit === key} onChange={() => update('unit', key)} />{label}</label>)}</div>{unitLocked && <small>A unidade só muda com o saldo zerado.</small>}</fieldset>}
        {isStockEntry ? <label className="inventory-entry-field">Quantidade de entrada ({unit}) *<input type="number" min={step} step={step} value={form.quantity} onChange={(event) => update('quantity', event.target.value)} placeholder="0,00" required /><small>Saldo atual: {formatQuantity(currentQuantity, unit)}. Preço médio após a entrada: {projectedUnitPrice.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/{unit}.</small></label> : <div className="inventory-form-grid"><label className={isEditing ? 'inventory-readonly-field' : ''}>{isEditing ? `Quantidade disponível (${unit}) — somente leitura` : `Quantidade disponível (${unit}) *`}<input type="number" min="0" step={step} value={form.quantity} onChange={(event) => update('quantity', event.target.value)} readOnly={isEditing} aria-readonly={isEditing} required /><small>{isEditing ? 'Altere o saldo usando uma entrada ou saída de estoque.' : 'Informe o saldo inicial do material.'}</small></label><label>Estoque mínimo ({unit})<input type="number" min="0" step={step} value={form.minimum} onChange={(event) => update('minimum', event.target.value)} /></label></div>}
        <label>{unitPriceLabel(unit)}<input type="number" min="0" step="0.01" value={form.unitPrice} onChange={(event) => update('unitPrice', event.target.value)} /></label>
        <div className="inventory-modal-actions"><button className="offer-modal-cancel" type="button" onClick={onClose} disabled={busy}>Cancelar</button><button className="inventory-add-button" type="submit" disabled={busy}>{processingPhoto ? 'Preparando foto...' : saving ? 'Salvando...' : isStockEntry ? 'Registrar entrada' : isEditing ? 'Salvar alterações' : 'Adicionar material'}</button></div>
      </form>
    </section>
  </div>
}

function InventoryExitModal({ kicker, example, item, iconSet, saving = false, error = '', onClose, onSave }) {
  useMobileModal(true, '.inventory-exit-modal', () => { if (!saving) onClose() })
  const unit = materialUnit(item.unit), step = quantityStep(unit), balance = Number(item.quantity) || 0
  const [form, setForm] = useState({ quantity: '', destination: '', notes: '' })
  const update = (field, value) => setForm((current) => ({ ...current, [field]: value }))
  const quantity = Number(form.quantity) || 0, over = quantity > balance + 1e-9
  function submit(event) {
    event.preventDefault()
    if (saving || quantity <= 0 || over) return
    onSave({ quantity, destination: form.destination.trim(), notes: form.notes.trim() })
  }
  return <div className="modal-backdrop inventory-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose() }}>
    <section className="inventory-modal inventory-exit-modal" role="dialog" aria-modal="true" aria-labelledby="inventory-exit-title" aria-busy={saving} onMouseDown={(event) => event.stopPropagation()}>
      <button className="inventory-modal-close" type="button" onClick={onClose} disabled={saving} aria-label="Fechar">×</button>
      <span className="inventory-kicker">{kicker}</span><h2 id="inventory-exit-title">Dar baixa</h2>
      <div className="inventory-exit-material"><MaterialVisual {...item} iconSet={iconSet} /><div><strong>{upper(item.name)}</strong><small>Saldo atual: {formatQuantity(balance, unit)}</small></div></div>
      {error && <p role="alert" className="workflow-error">{error}</p>}
      <form onSubmit={submit}>
        <label>Quantidade da baixa ({unit}) *<input type="number" min={step} max={balance} step={step} inputMode={wholeUnit(unit) ? 'numeric' : 'decimal'} value={form.quantity} onChange={(event) => update('quantity', event.target.value)} required autoFocus /><small className={over ? 'inventory-exit-over' : ''}>{over ? 'A baixa não pode ser maior que o saldo disponível.' : `Saldo após a baixa: ${formatQuantity(Math.max(0, balance - quantity), unit)}`}</small></label>
        <label>Retirado por / destino<input value={form.destination} maxLength={255} onChange={(event) => update('destination', event.target.value)} placeholder={example} /></label>
        <label>Observação<input value={form.notes} maxLength={500} onChange={(event) => update('notes', event.target.value)} /></label>
        <div className="inventory-modal-actions"><button className="offer-modal-cancel" type="button" onClick={onClose} disabled={saving}>Cancelar</button><button className="inventory-add-button" type="submit" disabled={saving || quantity <= 0 || over}>{saving ? 'Salvando...' : 'Dar baixa'}</button></div>
      </form>
    </section>
  </div>
}

function CalculatorFormatIcon({ format }) {
  const shapes = {
    flat: <path d="m5 20 4-14h15l-4 14H5Z" />,
    square: <path d="m7 8 10-4 8 4v10l-10 4-8-4V8Zm0 0 8 4 10-4m-10 4v10" />,
    round: <><ellipse cx="9" cy="12" rx="4" ry="7" /><path d="M9 5h10c3 0 5 3 5 7s-2 7-5 7H9" /><ellipse cx="19" cy="12" rx="4" ry="7" /></>,
    rectangular: <path d="m4 18 4-13h17l-4 13H4Z" />,
    hex: <path d="m5 9 8-5 8 5v8l-8 5-8-5V9Zm0 0 8 5 8-5m-8 5v8" />,
    coil: <><circle cx="13" cy="12" r="9" /><circle cx="13" cy="12" r="6" /><circle cx="13" cy="12" r="3" /></>,
    bushing: <><ellipse cx="8" cy="12" rx="4" ry="7" /><path d="M8 5h10c3 0 5 3 5 7s-2 7-5 7H8" /><ellipse cx="18" cy="12" rx="5" ry="7" /><ellipse cx="18" cy="12" rx="2.5" ry="4" /></>,
    plate: <path d="m4 18 5-13h17l-5 13H4Zm5-13 7 4m10-4-7 13" />,
    checkered: <path d="m4 18 5-13h17l-5 13H4Zm4-2h14M9 5l7 4m10-4-7 13" />,
    angle: <path d="M6 4h7v13h13v6H6V4Z" />,
    tee: <path d="M4 5h22v6h-8v13h-6V11H4V5Z" />,
    channel: <path d="M6 4h18v5H12v10h12v5H6V4Z" />,
    unequalChannel: <path d="M5 4h19v5H11v5h10v5H11v5H5V4Z" />,
    billet: <><ellipse cx="13" cy="12" rx="8" ry="9" /><path d="M13 3h5c4 0 7 4 7 9s-3 9-7 9h-5" /></>,
    squareTube: <><path d="m5 8 10-4 8 4v11l-10 3-8-4V8Zm0 0 8 4m10-4-10 4m0 0v10" /><path d="m10 10 3 1.5v5l-3-1.2v-5.3Z" /></>,
    roundTube: <><path d="m8 6 11-2c4-.4 7 3 7 8s-3 8-7 9l-11 2" /><ellipse cx="8" cy="14.5" rx="5" ry="8.5" transform="rotate(12 8 14.5)" /><ellipse cx="8" cy="14.5" rx="2.5" ry="5.5" transform="rotate(12 8 14.5)" /></>,
    rectangularTube: <><path d="m4 9 10-5h12v11l-10 5H4V9Zm0 0h12l10-5m-10 5v11" /><path d="m8 12 6-0.1v4l-6 .1v-4Z" /></>,
    scheduleTube: <><ellipse cx="8" cy="12" rx="5" ry="8" /><ellipse cx="8" cy="12" rx="2.5" ry="5" /><path d="M8 4h12c3 0 5 3 5 8s-2 8-5 8H8" /></>,
    squareRebar: <path d="m5 8 10-4 8 4v11l-10 3-8-4V8Zm0 0 8 4m10-4-10 4m0 0v10" />,
    roundRebar: <><ellipse cx="8" cy="12" rx="4" ry="7" /><path d="M8 5h12c3 0 5 3 5 7s-2 7-5 7H8" /><ellipse cx="20" cy="12" rx="4" ry="7" /></>,
    hexRebar: <><path d="m5 9 7-5 7 4v8l-7 5-7-4V9Zm0 0 7 4 7-5m-7 5v8" /><path d="m19 8 5 3v8l-5 2" /></>,
  }
  return <svg className="calculator-format-icon" viewBox="0 0 30 28" aria-hidden="true">{shapes[format] || <path d="M5 5h20v18H5z" />}</svg>
}

function Calculator({ collapsed, onToggle, activeNav, onNavigate, onLogout, tabs, onCloseTab, onReorderTabs }) {
  const [material, setMaterial] = useState('carbon')
  const [format, setFormat] = useState('flat')
  const [values, setValues] = useState({})
  // Results "por metro" can be read for another length: 1.000 mm (one meter) unless the person types 80, 800...
  const [pieceLength, setPieceLength] = useState('1000')
  const [conversion, setConversion] = useState('')
  const selectedFormat = calculatorFormats.find((item) => item.key === format)
  const selectedMaterial = calculatorMaterials.find((item) => item.key === material)
  const visibleFormats = calculatorFormats.filter((item) => item.materials.includes(material))
  const weightValue = calculatorWeight(format, selectedMaterial, values)
  const weight = weightValue > 0 ? weightValue : null
  const perMeter = selectedFormat.resultLabel === 'metro'
  const lengthMm = Number(pieceLength) > 0 ? Number(pieceLength) : 1000
  const lengthWeight = weight ? weight * lengthMm / 1000 : null
  const fieldPrefixes = { thickness: 'E', width: 'L', side: 'L', diameter: 'D', outerDiameter: 'DE', innerDiameter: 'DI', length: 'C', base: 'B', flangeLarge: 'A1', flangeSmall: 'A2', sideOne: 'L1', sideTwo: 'L2' }

  function formatWeight(value) {
    const inTons = value >= 1000
    const result = inTons ? value / 1000 : value
    return `${Number(result.toFixed(3)).toString().replace('.', ',')} ${inTons ? 't' : 'kg'}`
  }

  function clearMeasures() {
    setValues({})
    setPieceLength('1000')
  }

  function selectFormat(nextFormat) {
    setFormat(nextFormat)
    clearMeasures()
  }

  function selectMaterial(nextMaterial) {
    const nextFormat = calculatorFormats.find((item) => item.materials.includes(nextMaterial))
    setMaterial(nextMaterial)
    selectFormat(nextFormat.key)
  }

  return (
    <div className="dashboard-shell calculator-shell">
      <Sidebar collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} />
      <main className="calculator-main">
        <WorkspaceTabs tabs={tabs} activeNav={activeNav} onNavigate={onNavigate} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} />
        <div className="calculator-header"><div><span className="calculator-kicker">Ferramentas de produção</span><h1>Calculadora de pesos e medidas</h1><p>Selecione o material, o formato e informe as medidas em milímetros.</p></div><div className="calculator-unit-badge">Resultado por <strong>{selectedFormat.resultLabel}</strong></div></div>
        <div className="calculator-mobile-choices"><label>Material<select aria-label="Material" value={material} onChange={(event) => selectMaterial(event.target.value)}>{calculatorMaterials.map((item) => <option key={item.key} value={item.key}>{item.name}</option>)}</select></label><label>Formato<select aria-label="Formato" value={format} onChange={(event) => selectFormat(event.target.value)}>{visibleFormats.map((item) => <option key={item.key} value={item.key}>{item.name}</option>)}</select></label><div className="calculator-mobile-shape"><CalculatorFormatIcon format={format} /><span>{selectedFormat.name}</span><small>{selectedMaterial.density.toFixed(2).replace('.', ',')} g/cm³</small></div></div>
        <div className="calculator-workspace">
          <section className="calculator-materials"><h2>Primeiro escolha o <strong>Material</strong></h2><div className="material-list">{calculatorMaterials.map((item) => <button className={'material-option ' + (material === item.key ? 'material-option--selected' : '')} type="button" key={item.key} onClick={() => selectMaterial(item.key)}>{item.name}</button>)}</div><div className="density-note"><span>Densidade selecionada</span><strong>{selectedMaterial.density.toFixed(2).replace('.', ',')} g/cm³</strong></div></section>
          <section className="calculator-formats"><h2>Escolha o <strong>Formato</strong></h2><div className="format-grid">{visibleFormats.map((item) => <button className={'format-option ' + (format === item.key ? 'format-option--selected' : '')} type="button" key={item.key} onClick={() => selectFormat(item.key)}><span className="format-icon"><CalculatorFormatIcon format={item.key} /></span><span>{item.name}</span></button>)}</div></section>
          <section className="calculator-measures"><h2>Calcule por <strong>Medidas</strong></h2><div className="measure-fields">{selectedFormat.fields.map(([key, label]) => <label key={key}><span><b>{fieldPrefixes[key] || 'M'}</b> {label} (mm)</span><input type="number" min="0" step="0.01" value={values[key] || ''} onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))} placeholder="-" /></label>)}</div>{perMeter
            ? <div className="weight-result weight-result--length">
              <div className="weight-result-value"><span>{lengthMm === 1000 ? 'Peso por metro' : `Peso em ${lengthMm.toLocaleString('pt-BR')} mm`}</span><strong aria-live="polite">{lengthWeight ? formatWeight(lengthWeight) : '-'}</strong></div>
              <label className="weight-length" title="Comprimento da peça em milímetros. Padrão: 1.000 mm (1 metro)."><span>Comprimento</span><span className="weight-length-input"><input type="number" min="0" step="1" inputMode="decimal" aria-label="Comprimento (mm)" value={pieceLength} onChange={(event) => setPieceLength(event.target.value)} onBlur={() => { if (!(Number(pieceLength) > 0)) setPieceLength('1000') }} /><em aria-hidden="true">mm</em></span></label>
              {weight && lengthMm !== 1000 && <small>{formatWeight(weight)} por metro</small>}
            </div>
            : <div className="weight-result"><span>Peso por {selectedFormat.resultLabel}</span><strong>{weight ? formatWeight(weight) : '-'}</strong></div>}
          <button className="calculator-clear" type="button" onClick={clearMeasures}>Limpar medidas</button></section>
        </div>
        <div className="calculator-footnote"><strong>Como funciona?</strong><span>Selecione o material, escolha o formato e preencha as medidas em milímetros. O valor é calculado usando a densidade do material.</span></div>
        <section className="conversion-panel"><div className="conversion-copy"><h2>Conversão de Medidas</h2><p><strong>Precisão e eficiência</strong> nos processos produtivos são fundamentais. Converta medidas com a mesma tabela de referência usada na calculadora.</p></div><div className="conversion-controls"><label><span>Polegadas (&quot;)</span><select size="10" value={conversion} onChange={(event) => setConversion(event.target.value)}><option value="" disabled>Selecione</option>{conversionOptions.map((option) => <option value={option.key} key={option.key}>{option.inchLabel}</option>)}</select></label><span className="conversion-equals">=</span><label><span>Milímetros (mm)</span><select size="10" value={conversion} onChange={(event) => setConversion(event.target.value)}><option value="" disabled>Selecione</option>{conversionOptions.map((option) => <option value={option.key} key={option.key}>{option.millimeterLabel}</option>)}</select></label><div className="conversion-result">{conversion ? <><strong>{conversionOptions[Number(conversion)].inchLabel}&quot;</strong><span>=</span><strong>{conversionOptions[Number(conversion)].millimeterLabel} mm</strong></> : <><span>—</span><span>=</span><span>—</span></>}</div></div></section>
      </main>
    </div>
  )
}

// A piece made before: the new offer comes with the materials, stages and times of its history (see server/pieces.js).
// Returns false when the piece is new.
// `itemId`: another item of an offer with several (server/offerItems.js); none, the first.
async function applyPieceSuggestion(offer, itemId = null) {
  const query = new URLSearchParams({ name: offer.service, quantity: String(offer.quantity), offerId: offer.id })
  const { item } = await apiRequest(`/api/pieces/suggestion?${query}`)
  if (!item) return false
  await apiRequest(`/api/offers/${offer.id}/resources${itemId ? `?item=${encodeURIComponent(itemId)}` : ''}`, jsonOptions('PUT', item.resources))
  return item
}

// An employee is an operator (4-digit code), administrative (CPF and password) or both (`both`).
const operatesMachines = (type) => type === 'operator' || type === 'both'
const worksInOffice = (type) => type === 'administrative' || type === 'both'
const employeeType = (operator, staff) => operator && staff ? 'both' : staff ? 'administrative' : 'operator'
const employeeTypeLabel = (type) => [operatesMachines(type) && 'Operador', worksInOffice(type) && 'Administrativo'].filter(Boolean).join(' e ')

function RegistrationScreen({ kind, collapsed, onToggle, activeNav, onNavigate, onLogout, tabs, onCloseTab, onReorderTabs, offers = [], orders = [], onRefresh, onSelectOrder, onViewOffer }) {
  const isEmployee = kind === 'employee'
  const isClient = kind === 'client'
  const [records, setRecords] = useState([])
  const endpoint = isEmployee ? '/api/employees' : isClient ? '/api/clients' : '/api/admins'
  const emptyForm = () => isClient ? { name: '', documentType: 'cnpj', document: '', email: '', notes: '', city: '' } : { name: '', birthDate: '', cpf: '', email: '', password: '', identification: '', ...(isEmployee ? { type: 'operator', accessCode: '', sectorId: '' } : {}) }
  const [form, setForm] = useState(emptyForm)
  const [showPassword, setShowPassword] = useState(false)
  const [message, setMessage] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [activityEmployee, setActivityEmployee] = useState(null)
  const [passwordHistory, setPasswordHistory] = useState(false)
  const [changeHistory, setChangeHistory] = useState(null)
  const viewer = useContext(AdminIdentityContext)
  const [formOpen, setFormOpen] = useState(false)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const formId = `registration-form-${kind}`

  const [readRecords] = useState(() => latestOnly(() => apiRequest(endpoint)))
  const showRecords = (data) => setRecords(data.items)
  useEffect(() => {
    readRecords(showRecords).catch((error) => setMessage(error.message))
    // A client registered elsewhere (another tab, another person) enters the list.
    if (isClient) return pollWhileVisible(() => readRecords(showRecords).catch(() => {}), 30000)
  }, [endpoint])

  function formatClientDocument(value, documentType = form.documentType) {
    const digits = value.replace(/\D/g, '').slice(0, documentType === 'cnpj' ? 14 : 11)
    if (documentType === 'cnpj') return digits.replace(/(\d{2})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1/$2').replace(/(\d{4})(\d{1,2})$/, '$1-$2')
    return digits.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2')
  }

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
  }

  // The form lives in a modal: errors stay inside it, success closes it and shows the notice above the list.
  async function handleSubmit(event) {
    event.preventDefault()
    setFormError('')
    setSaving(true)
    try { await submitForm() } finally { setSaving(false) }
  }

  async function submitForm() {
    const setMessage = (text) => text.includes('sucesso') ? setNotice(text) : setFormError(text)
    if (isEmployee && operatesMachines(form.type) && !/^\d{4}$/.test(form.accessCode)) {
      setMessage('Informe o código de acesso do operador com 4 dígitos.')
      return
    }
    if (isEmployee) {
      try {
        await apiRequest(editingId !== null ? `/api/employees/${editingId}` : '/api/employees', jsonOptions(editingId !== null ? 'PUT' : 'POST', form))
        const data = await apiRequest('/api/employees')
        setRecords(data.items)
        setMessage(editingId !== null ? 'Funcionário atualizado com sucesso.' : 'Funcionário cadastrado com sucesso.')
        clearForm()
      } catch (error) { setMessage(error.message) }
      return
    }
    if (isClient) {
      const documentDigits = String(form.document || '').replace(/\D/g, '')
      const expectedLength = form.documentType === 'cnpj' ? 14 : 11
      if (documentDigits.length !== expectedLength) {
        setMessage(`Informe um ${form.documentType === 'cnpj' ? 'CNPJ' : 'CPF'} válido.`)
        return
      }
    }

    try {
      await apiRequest(editingId !== null ? `${endpoint}/${editingId}` : endpoint, jsonOptions(editingId !== null ? 'PUT' : 'POST', form))
      await readRecords(showRecords)
      setMessage(`${isClient ? 'Cliente' : 'Administrador'} ${editingId !== null ? 'atualizado' : 'cadastrado'} com sucesso.`)
      clearForm()
    } catch (error) { setMessage(error.message) }
  }

  function clearForm() {
    setForm(emptyForm())
    setEditingId(null)
    setShowPassword(false)
    setFormError('')
    setFormOpen(false)
  }
  const setNotice = (text) => setMessage(text)

  // The city of the CNPJ typed, from a public service (it receives only the CNPJ). It is looked up by itself once the CNPJ
  // is complete and the city is empty (2026-12-04); without an answer, the portal tries again after saving.
  const [findingCity, setFindingCity] = useState(false)
  const askedCity = useRef('')
  async function findCity(automatic = false) {
    const cnpj = String(form.document || '').replace(/\D/g, '')
    if (cnpj.length !== 14) return setFormError('Digite o CNPJ completo para buscar a cidade.')
    askedCity.current = cnpj
    setFindingCity(true)
    if (!automatic) setFormError('')
    try {
      const { city } = await apiRequest(`/api/clients/city/${cnpj}`)
      setForm((current) => String(current.document || '').replace(/\D/g, '') === cnpj && (!automatic || !String(current.city || '').trim()) ? { ...current, city } : current)
    } catch (error) { if (!automatic) setFormError(error.message) } finally { setFindingCity(false) }
  }
  useEffect(() => {
    const cnpj = String(form.document || '').replace(/\D/g, '')
    if (form.documentType === 'cnpj' && cnpj.length === 14 && !String(form.city || '').trim() && askedCity.current !== cnpj && !findingCity) findCity(true)
  }, [form.document, form.documentType])

  function newRecord() {
    clearForm()
    setMessage('')
    setFormOpen(true)
  }

  function editRecord(record) {
    setForm({ ...record, password: '', ...(isEmployee ? { accessCode: record.accessCode || '', sectorIds: record.sectorIds || [] } : {}) })
    setEditingId(record.id)
    setShowPassword(false)
    setFormError('')
    setMessage('')
    setFormOpen(true)
  }

  async function deleteRecord(id) {
    const record = records.find((item) => item.id === id)
    if (!record || !window.confirm(`Excluir o cadastro de ${record.name}?`)) return
    if (isEmployee) {
      try {
        await apiRequest(`/api/employees/${id}`, { method: 'DELETE' })
        setRecords((current) => current.filter((item) => item.id !== id))
        if (editingId === id) clearForm()
        setMessage('Funcionário excluído com sucesso. Os registros anteriores dele permanecem na OS.')
      } catch (error) { setMessage(error.message) }
      return
    }
    try {
      await apiRequest(`${endpoint}/${id}`, { method: 'DELETE' })
      setRecords((current) => current.filter((item) => item.id !== id))
      if (editingId === id) clearForm()
      setMessage(`${isClient ? 'Cliente' : 'Administrador'} excluído com sucesso.`)
    } catch (error) { setMessage(error.message) }
  }

  // Once the employee worked or authored something, the registration is kept for the history: it is deactivated instead.
  async function toggleActive(record) {
    const active = record.active === false
    if (!window.confirm(`${active ? 'Reativar' : 'Desativar'} o cadastro de ${record.name}?${active ? '' : ' O histórico continua no sistema, mas ele não poderá mais entrar nem iniciar trabalhos.'}`)) return
    try {
      await apiRequest(`/api/employees/${record.id}/active`, jsonOptions('PATCH', { active }))
      setRecords((current) => current.map((item) => item.id === record.id ? { ...item, active } : item))
      setMessage(`Funcionário ${active ? 'reativado' : 'desativado'} com sucesso.`)
    } catch (error) { setMessage(error.message) }
  }

  const passwordRequired = editingId === null || isEmployee && !worksInOffice(records.find((item) => item.id === editingId)?.type)
  // Checking one role keeps the other as it is; at least one stays checked. Only operators have sectors.
  function changeEmployeeRole(role, checked) {
    const operator = role === 'operator' ? checked : operatesMachines(form.type)
    const staff = role === 'staff' ? checked : worksInOffice(form.type)
    if (!operator && !staff) return
    update('type', employeeType(operator, staff))
    if (!operator) { update('sectorIds', []); update('allowedResources', null) }
  }
  function generateAccessCode() {
    const taken = new Set(records.filter((item) => item.id !== editingId).map((item) => item.accessCode))
    let code
    do code = String(Math.floor(Math.random() * 10000)).padStart(4, '0'); while (taken.has(code))
    update('accessCode', code)
  }

  const singular = isEmployee ? 'funcionário' : isClient ? 'cliente' : 'administrador'
  const title = isEmployee ? 'Funcionários' : isClient ? 'Clientes' : 'Administradores'
  const cpfMask = (value) => value.replace(/\D/g, '').slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2')
  // Administrative employees only see the administrators (ID and name: the server sends nothing else to them) and edit
  // operators only: the server refuses their changes to administrators and to the employees who sign in to the portal.
  const staffViewer = viewer?.role === 'staff'
  const readOnly = kind === 'admin' && staffViewer
  const locked = (record) => isEmployee && staffViewer && worksInOffice(record.type)
  // The name has the room; documents are formatted; the actions stay at the right. Headers sort, the search finds any field.
  const listColumns = isClient
    ? [{ key: 'name', label: 'Nome / razão social', value: (row) => row.name, search: true }, { key: 'notes', value: (row) => row.notes, search: true, hidden: true }, { key: 'document', label: 'CPF / CNPJ', value: (row) => row.document, search: true }, { key: 'city', label: 'Cidade', value: (row) => row.city || '', search: true }, { key: 'email', label: 'E-mail', value: (row) => row.email || '', search: true }]
    : [...(isEmployee ? [] : [{ key: 'id', label: 'ID', value: (row) => Number(row.id), numeric: true }]), { key: 'name', label: 'Nome', value: (row) => row.name, search: true },
      ...(isEmployee ? [{ key: 'type', label: 'Tipo', value: (row) => employeeTypeLabel(row.type) }, { key: 'sector', label: 'Setor', value: (row) => row.sectorName || '', search: true }, { key: 'accessCode', label: 'Código', value: (row) => row.accessCode || '', search: true }] : []),
      ...(readOnly ? [] : [{ key: 'cpf', label: 'CPF', value: (row) => row.cpf, search: true }, { key: 'email', label: 'E-mail', value: (row) => row.email || '', search: true }, { key: 'birthDate', label: 'Nascimento', value: (row) => row.birthDate || '' }])]
  const list = useRegistryList(records, listColumns, 'name', `registration-${kind}`)
  const shownColumns = listColumns.filter((column) => !column.hidden)
  const navigationProps = { collapsed, onToggle, activeNav, onNavigate, onLogout, tabs, onCloseTab, onReorderTabs }
  // Same pattern as Fornecedores: only the list on screen; adding and editing happen in a modal.
  return <AdminWorkspace Sidebar={Sidebar} WorkspaceTabs={WorkspaceTabs} navigationProps={navigationProps} title={title}>
    <div className="payable-heading-actions">{kind === 'admin' && viewer?.role !== 'staff' && <button className="admin-tool-button" type="button" onClick={() => setPasswordHistory(true)}><History size={17} />Histórico de senhas</button>}{!readOnly && <button className="admin-tool-button admin-tool-button--primary" type="button" onClick={newRecord}><Plus size={17} />Novo {singular}</button>}</div>
    {message && <p className={`registration-message ${message.includes('sucesso') ? 'registration-message--success' : 'registration-message--error'}`} role="status">{message}</p>}
    <RegistryToolbar list={list} total={records.length} singular={singular} plural={title.toLowerCase()} placeholder={isClient ? 'Nome, nome fantasia, CPF/CNPJ, cidade ou e-mail' : isEmployee ? 'Nome, código, CPF ou e-mail' : readOnly ? 'Nome' : 'Nome, CPF ou e-mail'} />
    <div className="payable-table-scroll"><table className={`payable-table payable-registry-table registration-table registry-table registry-table--${kind}`}><thead><tr>{shownColumns.map((column) => <SortHeader key={column.key} column={column} list={list} className={`registry-col-${column.key}`} />)}{!readOnly && <th className="registry-col-actions">Ações</th>}</tr></thead><tbody>
      {list.rows.map((record) => <tr key={record.id}>
        {!isEmployee && !isClient && <td data-label="ID" className="payable-id">{`ADM-${String(record.id).padStart(3, '0')}`}</td>}
        <td className="registry-name"><strong>{record.name}</strong>{isClient && record.preRegistered && <span className="registry-badge registry-badge--operator">Pré-cadastro</span>}{isClient && record.notes && <small title={record.notes}>{record.notes}</small>}{isEmployee && record.active === false && <small className="registry-inactive">Desativado</small>}</td>
        {isEmployee && <><td data-label="Tipo"><span className="registry-badges">{operatesMachines(record.type) && <span className="registry-badge registry-badge--operator">Operador</span>}{worksInOffice(record.type) && <span className="registry-badge registry-badge--admin">Administrativo</span>}{record.panelAccount && <span className="registry-badge registry-badge--panel">Painel (TV)</span>}</span></td><td data-label="Setor">{record.sectorName || <span className="registry-empty">—</span>}</td><td data-label="Código" className="registry-code">{!operatesMachines(record.type) ? <span className="registry-empty">—</span> : record.accessCode || <span className="registry-empty">—</span>}</td></>}
        {!readOnly && <><td data-label={isClient ? 'CPF / CNPJ' : 'CPF'} className="registry-document"><span>{isClient && <span className="registry-doc-type">{record.documentType === 'cpf' ? 'CPF' : 'CNPJ'}</span>}{documentLabel(isClient ? record.document : record.cpf)}</span></td>
        {isClient && <td data-label="Cidade">{upper(record.city) || <span className="registry-empty">—</span>}</td>}
        <td data-label="E-mail">{record.email || <span className="registry-empty">—</span>}</td>
        {!isClient && <td data-label="Nascimento">{record.birthDate ? record.birthDate.split('-').reverse().join('/') : <span className="registry-empty">—</span>}</td>}</>}
        {!readOnly && <td className="registry-actions"><div className="payable-registry-actions">
          {!locked(record) && <><button className="payable-icon" type="button" title="Editar" aria-label={`Editar ${record.name}`} onClick={() => !isEmployee && !isClient && Number(record.id) === 0 ? onNavigate('Configurações') : editRecord(record)}><Pencil size={16} /></button>
          {isEmployee && record.hasActivity ? <button className={`payable-icon${record.active === false ? ' payable-icon--inactive' : ''}`} type="button" title={record.active === false ? 'Reativar' : 'Desativar'} aria-label={`${record.active === false ? 'Reativar' : 'Desativar'} ${record.name}`} onClick={() => toggleActive(record)}><Power size={16} /></button>
            : <button className="payable-icon payable-danger" type="button" title="Excluir" aria-label={`Excluir ${record.name}`} onClick={() => deleteRecord(record.id)}><Trash2 size={16} /></button>}</>}
          {!isEmployee && <RegistryInfoButton name={record.name} label={isClient ? 'Histórico, OS e ofertas' : undefined} onClick={() => setChangeHistory(record)} />}
          {isEmployee && <RegistryInfoButton name={record.name} label="Histórico, atividades e pausas" onClick={() => setActivityEmployee(record)} />}
        </div></td>}
      </tr>)}
      {!list.rows.length && <tr><td colSpan={shownColumns.length + (readOnly ? 0 : 1)} className="payable-empty">{records.length ? 'Nenhum cadastro encontrado para a busca.' : 'Nenhum cadastro.'}</td></tr>}
    </tbody></table></div>
    {formOpen && <PayableModal title={`${editingId !== null ? 'Editar' : 'Novo'} ${singular}`} busy={saving} onClose={clearForm} footer={<><button className="admin-tool-button" type="button" disabled={saving} onClick={clearForm}>Cancelar</button><button className="admin-tool-button admin-tool-button--primary" type="submit" form={formId} disabled={saving}>Salvar</button></>}>
      <form id={formId} className="payable-form registration-modal-form" onSubmit={handleSubmit}><fieldset disabled={saving}>
        <label>{isClient ? 'Nome / razão social' : 'Nome completo'}<input value={form.name} maxLength={160} onChange={(event) => update('name', event.target.value)} required /></label>
        {isClient ? <>
          <label>Tipo de documento<select value={form.documentType} onChange={(event) => { const documentType = event.target.value; update('documentType', documentType); update('document', formatClientDocument(form.document, documentType)) }}><option value="cnpj">CNPJ</option><option value="cpf">CPF</option></select></label>
          <label>{form.documentType === 'cnpj' ? 'CNPJ' : 'CPF'}<input value={form.document} onChange={(event) => update('document', formatClientDocument(event.target.value))} inputMode="numeric" placeholder={form.documentType === 'cnpj' ? '00.000.000/0000-00' : '000.000.000-00'} required /></label>
          <label>Cidade / UF<span className="registration-access-code"><input className="upper-input" value={form.city || ''} maxLength={120} onChange={(event) => update('city', event.target.value)} placeholder="Opcional. Ex.: CANDEIAS / BA" />{form.documentType === 'cnpj' && <button type="button" disabled={findingCity} onClick={() => findCity()}>{findingCity ? 'Buscando...' : 'Buscar pelo CNPJ'}</button>}</span><small className="payable-hint">Aparece só nas telas do sistema, não vai para o PDF nem para o e-mail.</small></label>
          <label>E-mail<input type="email" value={form.email || ''} onChange={(event) => update('email', event.target.value)} placeholder="Opcional" /></label>
          <label>Prazo de pagamento (dias)<input type="number" min={1} max={365} step={1} inputMode="numeric" value={form.paymentDays ?? ''} onChange={(event) => update('paymentDays', event.target.value)} placeholder="Opcional. Ex.: 45" /><small className="payable-hint">Preenche o pagamento da proposta (no PDF: "45 dias").</small></label>
          <label>Observação<textarea rows={3} maxLength={1000} value={form.notes || ''} onChange={(event) => update('notes', event.target.value)} placeholder="Opcional" /></label>
        </> : <>
          {isEmployee && <fieldset className="registration-roles"><legend>Tipo de funcionário</legend>
            <div className="registration-roles-options"><label><input type="checkbox" checked={operatesMachines(form.type)} onChange={(event) => changeEmployeeRole('operator', event.target.checked)} />Operador</label><label><input type="checkbox" checked={worksInOffice(form.type)} disabled={staffViewer} onChange={(event) => changeEmployeeRole('staff', event.target.checked)} />Administrativo</label></div>
            <small className="payable-hint">{[operatesMachines(form.type) && 'Operador: entra na conta do operador com o código de 4 dígitos.', worksInOffice(form.type) && 'Administrativo: entra no sistema com CPF e senha, sem a Gestão Financeira.', staffViewer && 'Somente administradores dão o acesso Administrativo.'].filter(Boolean).join(' ')}</small></fieldset>}
          {isEmployee && worksInOffice(form.type) && <fieldset className="registration-roles"><legend>Uso da conta</legend>
            <div className="registration-roles-options"><label><input type="checkbox" checked={form.panelAccount === true} onChange={(event) => update('panelAccount', event.target.checked)} />Conta de painel (TV)</label></div>
            <small className="payable-hint">Conta usada somente para exibir as telas na TV. Não aparece na Produtividade, nos relatórios nem nas listas de pessoas.</small></fieldset>}
          {/* Setores são só dos operadores (fila do tablet); o administrativo não usa. */}
          {isEmployee && operatesMachines(form.type) && <SectorPicker by="id" value={form.sectorIds || []} onChange={(ids) => update('sectorIds', ids)} hint="Opcional. O operador vê no tablet a fila planejada dos seus setores. Para criar um setor novo, use Cadastros › Setores." />}
          {isEmployee && operatesMachines(form.type) && <OperatorMachinePicker sectorIds={form.sectorIds || []} value={form.allowedResources || null} onChange={(allowed) => update('allowedResources', allowed)} />}
          {/* Operators may be registered without birth date and e-mail; administrative employees need the e-mail (the reset code goes to it) and administrators need both. */}
          <label>Data de nascimento<input type="date" aria-label="Data de nascimento" value={form.birthDate || ''} onChange={(event) => update('birthDate', event.target.value)} required={!isEmployee} />{isEmployee && <small className="payable-hint">Opcional.</small>}</label>
          <label>CPF<input value={form.cpf} onChange={(event) => update('cpf', cpfMask(event.target.value))} inputMode="numeric" placeholder="000.000.000-00" required /></label>
          <label>E-mail<input type="email" value={form.email || ''} onChange={(event) => update('email', event.target.value)} required={!isEmployee || worksInOffice(form.type)} placeholder={isEmployee && !worksInOffice(form.type) ? 'Opcional' : undefined} />{isEmployee && worksInOffice(form.type) && <small className="payable-hint">Obrigatório: é para este e-mail que vai o código de "Esqueci minha senha".</small>}</label>
          {isEmployee && operatesMachines(form.type) && <label>Código de acesso<span className="registration-access-code"><input value={form.accessCode} onChange={(event) => update('accessCode', event.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" maxLength={4} pattern="[0-9]{4}" placeholder="Ex.: 4827" autoComplete="off" required /><button type="button" onClick={generateAccessCode}>Gerar código</button></span><small className="payable-hint">4 dígitos, diferente para cada operador.</small></label>}
          {(!isEmployee || worksInOffice(form.type)) && <label>Senha<span className="registration-password"><input type={showPassword ? 'text' : 'password'} value={form.password} onChange={(event) => update('password', event.target.value)} placeholder={passwordRequired ? 'Crie uma senha de acesso' : 'Deixe em branco para manter a senha atual'} minLength={6} required={passwordRequired} autoComplete="new-password" /><button type="button" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}><EyeIcon crossed={!showPassword} /></button></span><small className="payable-hint">{passwordRequired ? 'Mínimo de 6 caracteres.' : 'Preencha somente se quiser trocar a senha.'}</small></label>}
        </>}
        {formError && <p className="admin-tool-error" role="alert">{formError}</p>}
      </fieldset></form>
    </PayableModal>}
    {/* Funcionários (2026-12-22): the history of the registration, the activities and the pauses, in tabs (src/PauseUsage.jsx). */}
    {activityEmployee && <EmployeeInfoModal record={activityEmployee} onSelectOrder={onSelectOrder} onClose={() => setActivityEmployee(null)} />}
    {passwordHistory && <PasswordHistoryModal onClose={() => setPasswordHistory(false)} />}
    {/* Clientes (2026-12-22): the history, the OS and the offers of the client, in tabs (src/RegistryWorkModal.jsx). */}
    {changeHistory && (isClient ? <RegistryWorkModal registry="clients" label="Cliente" record={changeHistory} offers={offers} orders={orders} onRefresh={onRefresh} onSelectOrder={onSelectOrder} onViewOffer={onViewOffer} onClose={() => setChangeHistory(null)} />
      : <RegistryHistoryModal registry="admins" record={changeHistory} onClose={() => setChangeHistory(null)} />)}
  </AdminWorkspace>
}

// Time since the proposal was sent (its last e-mail) or, while the portal sent no e-mail, since its PDF was generated: then it
// says "Gerada há", because nothing proves it reached the client (2026-11-30, OF-2026-0113). After 7 days it turns orange.
const PROPOSAL_FOLLOW_UP_DAYS = 7
function sentSinceText(at, now = Date.now(), verb = 'Enviada') {
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60000))
  if (minutes < 1) return `${verb} agora há pouco`
  if (minutes < 60) return `${verb} há ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${verb} há ${hours} ${hours === 1 ? 'hora' : 'horas'}`
  const days = Math.floor(hours / 24)
  return `${verb} há ${days} ${days === 1 ? 'dia' : 'dias'}`
}
function ProposalSentSince({ at, sent }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer) }, [])
  const late = now - Date.parse(at) >= PROPOSAL_FOLLOW_UP_DAYS * 86400000
  const when = new Date(at).toLocaleString('pt-BR', { timeZone: 'America/Bahia' })
  const title = `${sent ? `Proposta enviada por e-mail em ${when}` : `Proposta gerada em ${when} · nenhum e-mail enviado pelo portal`}${late ? ' · sem resposta há mais de 7 dias' : ''}`
  return <span className={`offer-sent-since${late ? ' offer-sent-since--late' : ''}`} title={title}><Clock3 size={12} aria-hidden="true" />{sentSinceText(at, now, sent ? 'Enviada' : 'Gerada')}</span>
}

// The analysis of an offer: POST puts it there, PUT writes the observation, DELETE takes it back to "Em aberto".
const saveOfferAnalysis = (offer, method, note) => apiRequest(`/api/offers/${encodeURIComponent(offer.id)}/analysis`, method === 'DELETE' ? { method } : jsonOptions(method, { note }))

const offerFilters = [
  // Inserted with "Deixar oferta em aberto e notificar" and not taken over yet, or left by the person creating it. Since
  // 2026-11-27 first, and with the offers of the site nobody took over yet (the chip "Site" left: they wait the same way).
  // Since 2026-12-19 also the ones with everything filled in and no quote yet; "Em análise" is only what a person put there
  // ("Colocar em análise", server/offerAnalysis.js).
  { key: 'open', label: 'Em aberto', tone: 'new', match: openOffer },
  { key: 'review', label: 'Em análise', match: inAnalysis },
  // 2026-12-16: the ones whose proposal screen was saved have their own tab, as their status says.
  { key: 'saved', label: 'Proposta salva', match: savedProposal },
  { key: 'proposed', label: 'Propostas geradas' },
  { key: 'accepted', label: 'Aceitas' },
  { key: 'rejected', label: 'Recusadas' },
  // TCK-0012: the offers whose Prazo para enviar a proposta is over or falls today, still without a proposal.
  { key: 'deadline', label: 'Prazo vencendo', tone: 'late', match: (offer) => proposalDue(offer, todayBahia()) },
]
const offerMatchesFilter = (filter, offer) => filter.match ? filter.match(offer) : offer.status === filter.key
const listExports = [{ key: 'full', label: 'PDF completo', format: 'pdf' }, { key: 'simple', label: 'PDF simplificado', format: 'pdf' }, { key: 'png', label: 'PNG', format: 'image' }]

const offerColumns = [
  { key: 'service', label: 'Peça / Serviço', value: (offer) => workTitle(offer) },
  { key: 'company', label: 'Cliente', value: (offer) => offer.company },
  { key: 'label', label: 'Etiqueta', value: (offer) => offer.labelNumber },
  { key: 'quantity', label: 'Quantidade', value: (offer) => (quantityPending(offer) ? 0 : Number(offer.quantity)), numeric: true },
  { key: 'requestedAt', label: 'Data de solicitação', value: (offer) => offer.requestedAt, numeric: true },
  { key: 'deadline', label: 'Prazo de execução', value: (offer) => termOrder(offer.deadline), numeric: true },
  // TCK-0012: the day to send the proposal by (the earliest first).
  { key: 'proposalDeadline', label: 'Proposta até', value: (offer) => offer.proposalDeadline || '' },
  { key: 'status', label: 'Status', value: (offer) => offerStage(offer) || offer.status },
  { key: 'origin', label: 'Origem', value: (offer) => offer.origin || offer.source },
]
function Offers({ collapsed, onToggle, activeNav, onNavigate, onLogout, tabs, onCloseTab, onReorderTabs, offers, orders = [], onRefresh, onSelectOffer, onViewOffer, onSelectOrder, workflowError, user }) {
  const cityOf = useClientCity()
  // An accepted offer whose OS is already concluded (NF-e attached or "Concluir sem NF-e") says "OS concluída" in the
  // place of "Aceita", apart from the ones still in progress (2026-12-04).
  const concludedOrders = new Set(orders.filter((order) => order.operation?.status === 'completed' && order.operation.completionAcknowledgedAt).map((order) => order.code))
  // With several items, once every OS of the offer is concluded.
  const orderConcluded = (offer) => offer.status === 'accepted' && itemOrderCodes(offer).length > 0 && itemOrderCodes(offer).every((code) => concludedOrders.has(code))
  const [activeFilter, setActiveFilter] = useSavedState('offers', 'filter', 'all')
  const [search, setSearch] = useSavedState('offers', 'search', '')
  // Filtros (2026-12-15, src/workFilters.js): they add to the tab and to the search, and stay when the person comes back.
  const [savedAdvanced, setAdvanced] = useSavedState('offers', 'advanced', emptyWorkFilters)
  const advanced = useMemo(() => normalizeWorkFilters(savedAdvanced, 'offers'), [savedAdvanced])
  const [manualOpen, setManualOpen] = useState(false)
  const [rejectingOffer, setRejectingOffer] = useState(null)
  const [decliningOffer, setDecliningOffer] = useState(null)
  const [undoingOffer, setUndoingOffer] = useState(null)
  const [unrejectingOffer, setUnrejectingOffer] = useState(null)
  // "Ver motivo" of a refused offer (2026-11-29). The notices of Ofertas recusadas open it from any screen: the id waits
  // in the session until the list has the offer.
  const [reasonOfferId, setReasonOfferId] = useState(null)
  const reasonOffer = reasonOfferId ? offers.find((offer) => offer.id === reasonOfferId && offer.status === 'rejected') : null
  useEffect(() => {
    const open = (id) => { if (!id) return; sessionStorage.removeItem(rejectionOpenKey); setReasonOfferId(id) }
    open(sessionStorage.getItem(rejectionOpenKey))
    const listen = ({ detail }) => open(detail)
    window.addEventListener(rejectionOpenKey, listen)
    return () => window.removeEventListener(rejectionOpenKey, listen)
  }, [])
  // The refusal was undone meanwhile: nothing to show.
  useEffect(() => { if (reasonOfferId && !reasonOffer && offers.some((offer) => offer.id === reasonOfferId)) setReasonOfferId(null) }, [offers, reasonOfferId, reasonOffer])
  const [acceptingOffer, setAcceptingOffer] = useState(null)
  const [unacceptingOffer, setUnacceptingOffer] = useState(null), [choosingOrders, setChoosingOrders] = useState(null)
  const [takingOverOffer, setTakingOverOffer] = useState(null)
  // "Colocar em análise" and "Ver análise" (OfferAnalysis.jsx): the offer comes from the list, so what changes is seen at once.
  const [analysingOffer, setAnalysingOffer] = useState(null), [analysisId, setAnalysisId] = useState(null)
  const analysisOffer = analysisId ? offers.find((offer) => offer.id === analysisId && inAnalysis(offer)) : null
  useMobileModal(manualOpen, '.offer-manual-modal', () => setManualOpen(false))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // `items`: the other items of the quotation (the first is the peça/serviço of the form, with `itemDescription` and
  // `itemAttachments`), server/offerItems.js. `attachments`: the files of the whole offer.
  const emptyForm = { cnpj: '', company: '', requesters: [''], buyer: '', requestedAt: '', deadline: '', proposalDeadline: '', title: '', service: '', quantity: '', quantityUnit: 'un', quantityPending: false, description: '', itemDescription: '', labelNumber: '', labelWithoutNumber: false, attachments: [], itemAttachments: [], open: false, items: [] }
  const [manualForm, setManualForm] = useState(emptyForm)
  // "Deixar oferta em aberto e notificar" comes checked for some accounts (OPEN_OFFER_DEFAULT_CPFS on the server).
  const [openDefault, setOpenDefault] = useState(false)
  useEffect(() => { apiRequest('/api/offers/open-default').then((data) => setOpenDefault(Boolean(data.checked))).catch(() => {}) }, [])
  const [pieces, setPieces] = useState([])
  const [clients, setClients] = useState([])
  const [requesters, setRequesters] = useState([])
  const [buyers, setBuyers] = useState([])
  // "Solicitante cadastrado automaticamente" (or the buyer, or both): a discreet notice for 4 seconds after the offer is added.
  const [requesterNotice, setRequesterNotice] = useState('')
  useEffect(() => {
    if (!requesterNotice) return
    const timer = setTimeout(() => setRequesterNotice(''), 4000)
    return () => clearTimeout(timer)
  }, [requesterNotice])
  // The client whose requesters and buyers are offered: the registered client with the typed CPF/CNPJ.
  const manualClient = documentDigits(manualForm.cnpj) ? clients.find((item) => documentDigits(item.document) === documentDigits(manualForm.cnpj)) : null
  // Shown on the list itself: the creation modal is already closed when something after the creation fails.
  const [pageNotice, setPageNotice] = useState('')
  const [readClients] = useState(() => latestOnly(() => apiRequest('/api/clients')))
  useEffect(() => {
    if (!manualOpen) return
    apiRequest('/api/pieces').then((data) => setPieces(data.items || [])).catch(() => setPieces([]))
    apiRequest('/api/requesters').then((data) => setRequesters(data.items || [])).catch(() => setRequesters([]))
    apiRequest('/api/buyers').then((data) => setBuyers(data.items || [])).catch(() => setBuyers([]))
    // A client registered while the form is open (another tab, another person) enters the list.
    const loadClients = () => readClients((data) => setClients(data.items || [])).catch(() => {})
    loadClients()
    return pollWhileVisible(loadClients, 30000)
  }, [manualOpen])
  // Same magnifier as the services panels (src/workSearch.js): quote number and attachments too, the OS's included.
  const workSearch = createWorkSearch(offers, orders)
  const offerFactsList = useMemo(() => offers.map((offer) => offerFacts(offer, orders)), [offers, orders])
  const factsOf = useMemo(() => new Map(offers.map((offer, index) => [offer.id, offerFactsList[index]])), [offers, offerFactsList])
  const inTabAndSearch = (offer) => {
    const filter = offerFilters.find((item) => item.key === activeFilter)
    return (!filter || offerMatchesFilter(filter, offer))
      && workSearch.offer(offer, search)
  }
  const filteredOffers = offers.filter((offer) => inTabAndSearch(offer) && matchesWorkFilters(factsOf.get(offer.id), advanced))
  // How many the window of the Filtros would leave, while they are being chosen.
  const previewOffers = (draft) => offers.filter((offer) => inTabAndSearch(offer) && matchesWorkFilters(factsOf.get(offer.id), draft)).length
  // TCK-0012: without a title chosen, the offers late, due today or in the next 2 days for their proposal come first.
  const today = todayBahia()
  const offerList = useTableSort(urgentFirst(filteredOffers, today), offerColumns, null, 'offers')
  // The column Status: its title and the lines below it (Exportar prints the same).
  const statusOf = (offer) => ({
    title: offerStage(offer) || (orderConcluded(offer) ? 'OS concluída' : offer.status === 'proposed' ? 'Proposta gerada' : offer.status === 'rejected' ? offer.proposalDecline ? `Proposta ${offer.proposalDecline.key} recusada` : 'Recusada' : isMultiItem(offer) ? acceptedItemsText(offer).title : 'Aceita'),
    details: [inAnalysis(offer) && `${upper(offer.analysis.byName)} · desde ${new Date(offer.analysis.at).toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' })}`, inAnalysis(offer) && offer.analysis.note, savedProposal(offer) && `Opção ${offer.proposalDraft.selectedKey}`, isMultiItem(offer) ? offer.status === 'accepted' && acceptedItemsText(offer).detail : offer.orderCode, offer.labelQuote?.pending && labelQuotePendingText, offer.proposalDecline?.reason],
  })
  const firstOrderOf = (offer) => itemOrderCodes(offer).length ? orders.find((order) => order.code === itemOrderCodes(offer)[0]) : null

  // Exportar (2026-12-15): what is on the list, with its tab, search and order, in PDF completo, PDF simplificado or PNG.
  const [exporting, setExporting] = useState('')
  async function exportList(kind) {
    setExporting(kind === 'png' ? 'Gerando a imagem...' : 'Gerando PDF...'); setPageNotice('')
    try {
      const filter = offerFilters.find((item) => item.key === activeFilter), column = offerColumns.find((item) => item.key === offerList.sort.key)
      const filters = [
        `Filtro: ${filter ? filter.label : 'todas as ofertas'}`,
        search.trim() && `Busca: “${search.trim()}”`,
        describeWorkFilters(advanced, 'offers').length > 0 && `Filtros: ${describeWorkFilters(advanced, 'offers').map((chip) => chip.text).join(' · ')}`,
        column ? `Ordem: ${column.label} (${offerList.sort.direction === 1 ? 'crescente' : 'decrescente'})` : 'Ordem: a da tela, com as propostas de prazo vencendo primeiro',
      ].filter(Boolean)
      const rows = offerList.rows.map((offer) => offerExportRow(offer, { status: statusOf(offer), order: firstOrderOf(offer), city: cityOf(offer.cnpj) || '', today }))
      const message = await exportOfferList(kind, { offers: rows, filters })
      if (message) setRequesterNotice(message)
    } catch (caught) { setPageNotice(caught.message) } finally { setExporting('') }
  }

  function updateManualForm(field, value) {
    setManualForm((current) => ({ ...current, [field]: value }))
  }

  // A document typed by hand also finds the registered client, filling the company while it is still empty.
  function changeManualDocument(value) {
    const cnpj = maskClientDocument(value), client = clients.find((item) => documentDigits(item.document) === documentDigits(cnpj))
    setManualForm((current) => ({ ...current, cnpj, company: !current.company.trim() && client ? client.name : current.company }))
  }

  async function addOffer(event) {
    event.preventDefault()
    setSaving(true)
    setError('')
    setPageNotice('')
    let created = false
    try {
      const { attachments, itemAttachments, items, ...fields } = manualForm
      const { item, clientCreated, requestersCreated = 0, buyerCreated } = await apiRequest('/api/offers', jsonOptions('POST', { ...fields, items: items.map(({ attachments: _files, ...entry }) => entry) }))
      created = true
      // "Cliente, 2 solicitantes e comprador cadastrados automaticamente".
      const registered = [clientCreated && 'cliente', requestersCreated > 1 ? `${requestersCreated} solicitantes` : requestersCreated ? 'solicitante' : '', buyerCreated && 'comprador'].filter(Boolean)
      const names = registered.join(', ').replace(/, ([^,]*)$/, ' e $1')
      const contacts = names && `${names[0].toUpperCase()}${names.slice(1)} ${registered.length > 1 || requestersCreated > 1 ? 'cadastrados' : 'cadastrado'} automaticamente`
      if (contacts) setRequesterNotice(contacts)
      if (clientCreated) readClients((data) => setClients(data.items || [])).catch(() => {})
      // One file per request, as the details screen sends them; a file that fails does not stop the others.
      const sends = [...itemAttachments.map((file) => [file, MAIN_ITEM]), ...(item.extraItems || []).flatMap((saved, index) => items[index].attachments.map((file) => [file, saved.id])), ...attachments.map((file) => [file])]
      const failed = await sendFiles(sends, (file, itemId) => uploadOfferAttachment(item.id, file, itemId))
      if (failed.length) throw new Error(`${failed.join(', ')}. Abra a oferta e anexe ${failed.length === 1 ? 'esse arquivo' : 'esses arquivos'} novamente`)
      try {
        await applyPieceSuggestion(item)
        for (const extra of item.extraItems || []) await applyPieceSuggestion({ ...extra, id: item.id }, extra.id)
      } catch (caught) { setPageNotice(`A oferta ${item.code} foi criada, mas não foi possível preencher com o histórico da peça (${caught.message}). Abra a oferta e use "Preencher com o histórico".`) }
      await onRefresh()
      setManualForm(emptyForm)
      setManualOpen(false)
      setActiveFilter('all')
      setAdvanced(emptyWorkFilters)
      // An open offer stays on the list for the people in charge; otherwise it is still being created by whoever added it:
      // its details open right away, and only "Fazer proposta" finishes it.
      if (item.openForTeam) return setRequesterNotice(`Oferta ${item.code} em aberto: os responsáveis foram notificados${contacts ? ` · ${contacts}` : ''}`)
      onSelectOffer(item.id)
    } catch (caught) {
      if (created) setPageNotice(`Solicitação cadastrada, mas não foi possível salvar o anexo ou atualizar a lista: ${caught.message}`)
      else setError(caught.message)
      if (created) {
        setManualForm(emptyForm)
        setManualOpen(false)
        setActiveFilter('all')
        setAdvanced(emptyWorkFilters)
      }
      try { await onRefresh() } catch { /* O erro de carregamento aparece na tela. */ }
    } finally {
      setSaving(false)
    }
  }

  // Who is creating the offer opens it; anybody else is asked first and, confirming, becomes the one creating it.
  // A site offer nobody assumed opens straight away: whoever opens it becomes the one in charge, without the question.
  // An open offer opened by whoever inserted it (to check it or attach a file) stays open for the people in charge.
  async function openCreatingOffer(offer) {
    const mine = (id) => id != null && user?.id != null && String(id) === String(user.id)
    if (mine(offer.editingBy?.id)) return onSelectOffer(offer.id)
    if (offer.openForTeam && !offer.editingBy && mine(offer.createdBy)) return onSelectOffer(offer.id)
    if ((offer.origin === 'Site' || offer.openForTeam) && !offer.editingBy) {
      try {
        await apiRequest(`/api/offers/${encodeURIComponent(offer.id)}/take-over`, jsonOptions('POST', {}))
        await onRefresh()
        return onSelectOffer(offer.id)
      } catch (error) {
        setPageNotice(error.message)
        return
      }
    }
    setTakingOverOffer(offer)
  }

  async function rejectOffer(offer, justification = '') {
    await apiRequest(`/api/offers/${encodeURIComponent(offer.id)}/reject`, jsonOptions('POST', { justification }))
    await onRefresh()
  }
  async function saveJustification(offer, justification) {
    await apiRequest(`/api/offers/${encodeURIComponent(offer.id)}/rejection`, jsonOptions('PUT', { justification }))
    await onRefresh()
  }

  async function changeAnalysis(offer, method, note, notice) {
    await saveOfferAnalysis(offer, method, note)
    await onRefresh()
    if (notice) setRequesterNotice(notice)
  }

  async function declineProposal(offer, decline) {
    await apiRequest(`/api/offers/${encodeURIComponent(offer.id)}/decline`, jsonOptions('POST', decline))
    await onRefresh()
  }

  return (
    <div className="dashboard-shell offers-shell">
      <Sidebar collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} />
      <main className="offers-main">
        <WorkspaceTabs tabs={tabs} activeNav={activeNav} onNavigate={onNavigate} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} />
        <div className="offers-header"><div><h1>Ofertas de serviços</h1><p>Solicitações cadastradas para análise e retorno comercial.</p></div><label className="global-search"><Icon name="search" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={workSearchPlaceholder} aria-label="Buscar ofertas" /></label></div>
        {pageNotice && <p className="workflow-error offers-page-notice" role="alert">{pageNotice}<button type="button" className="offers-page-notice-close" aria-label="Fechar aviso" onClick={() => setPageNotice('')}>×</button></p>}
        {(error || workflowError) && <p className="workflow-error" role="alert">{error || workflowError}</p>}
        <section className="offers-board">
          <div className="offers-board-toolbar">
            <div className="offer-filters">
              {offerFilters.map((filter) => <button className={`offer-filter offer-filter--${filter.tone || filter.key} ${activeFilter === filter.key ? 'offer-filter--selected' : ''}`} type="button" key={filter.key} onClick={() => setActiveFilter(activeFilter === filter.key ? 'all' : filter.key)}><span>{filter.label}</span><strong>{offers.filter((offer) => offerMatchesFilter(filter, offer)).length}</strong></button>)}
              <div className="offers-export"><WorkFiltersButton screen="offers" filters={advanced} onChange={setAdvanced} facts={offerFactsList} preview={previewOffers} /><ExportMenu options={listExports} busy={exporting} disabled={Boolean(exporting) || !offerList.rows.length} title="Baixa as ofertas que estão na lista, com o filtro, a busca e a ordem escolhidos" onExport={exportList} /></div>
              <button className="manual-offer-button" type="button" onClick={() => { setError(''); setManualForm((current) => ({ ...current, open: openDefault, requestedAt: current.requestedAt || todayBahia() })); setManualOpen(true) }}><Icon name="plus" />Inserir oferta</button>
            </div>
          </div>
          <WorkFilterChips screen="offers" filters={advanced} onChange={setAdvanced} />
          <div className="offers-table-wrap"><div className="offers-table">
            <div className="offers-table-row offers-table-header">{offerColumns.map((column) => <SortHeader key={column.key} as="span" column={column} list={offerList} />)}<span>Ações</span></div>
            {offerList.rows.map((offer) => <div className={`offers-table-row${proposalDeadlineBadge(offer, today) ? ` offers-table-row--deadline-${proposalDeadlineBadge(offer, today).tone}` : ''}`} key={offer.id}>
              <div className="offer-piece"><strong className="offer-piece-title"><b className="offer-piece-name">{upper(workTitle(offer))}</b>{hasOwnTitle(offer) ? <small className="offer-piece-more offer-piece-items">{titleItemsText(offer)}</small> : isMultiItem(offer) && <small className="offer-piece-more">{moreItemsText(offer)}</small>}</strong><span>{offer.code}</span><WorkNumbers as="span" record={offer} order={itemOrderCodes(offer).length ? orders.find((order) => order.code === itemOrderCodes(offer)[0]) : null} /></div>
              <span data-label="Cliente">{offer.company}{cityOf(offer.cnpj) && <small className="client-city">{upper(cityOf(offer.cnpj))}</small>}</span><span data-label="Etiqueta">{offer.labelNumber || (offer.labelWithoutNumber ? 'Sem número' : "—")}</span><span data-label="Quantidade">{isMultiItem(offer) ? <ItemsQuantity offer={offer} /> : quantityText(offer, { short: true })}</span><span data-label="Solicitação">{displayDate(requestDay(offer.requestedAt))}</span><span data-label="Prazo">{termText(offer.deadline) || '—'}{!offer.deadline && <DesiredDate offer={offer} />}</span><ProposalDeadlineCell offer={offer} today={today} />
              <div className="offer-status-cell"><div className={`offer-table-status offer-table-status--${savedProposal(offer) ? 'saved' : inAnalysis(offer) ? 'review' : offerStage(offer) ? 'creating' : orderConcluded(offer) ? 'concluded' : offer.status}`}><strong>{statusOf(offer).title}</strong>{savedProposal(offer) && <span>Opção {offer.proposalDraft.selectedKey}</span>}{isMultiItem(offer) ? offer.status === 'accepted' && <span>{acceptedItemsText(offer).detail}</span> : offer.orderCode && <span>{offer.orderCode}</span>}{offer.labelQuote?.pending && <span>{labelQuotePendingText}</span>}{offer.proposalDecline?.reason && <span>{offer.proposalDecline.reason}</span>}</div>{offer.status === 'proposed' && offer.proposal?.generatedAt && <ProposalSentSince at={currentQuote(offer)?.sentAt || offer.proposal.generatedAt} sent={Boolean(currentQuote(offer)?.sentAt)} />}{offer.status === 'review' && <LostQuoteLine offer={offer} />}<OfferAnalysisNote offer={offer} /></div>
              <span data-label="Origem">{offer.origin}</span>
              <div className={`offer-table-actions${openOffer(offer) || inAnalysis(offer) ? ' offer-table-actions--open' : isCreating(offer) ? ' offer-table-actions--creating' : ''}`}>
                {offerStage(offer) && !savedProposal(offer) ? <><CreatingOfferBadge offer={offer} onOpen={() => isCreating(offer) ? openCreatingOffer(offer) : onSelectOffer(offer.id)} />{openOffer(offer) && <button className="offer-analyse-button" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setAnalysingOffer(offer) }}>Colocar em análise</button>}{inAnalysis(offer) && <button className="offer-reason-button" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setAnalysisId(offer.id) }}>Ver análise</button>}{rejectable(offer) && <button className="offer-reject-button" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setRejectingOffer(offer) }}><X size={15} aria-hidden="true" />Recusar</button>}{offer.status === 'review' && labelQuoteOffer(offer) && <button className="offer-accept-button offer-label-open" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setAcceptingOffer(offer) }}>✓ Abrir OS da etiqueta</button>}</> : offer.status === 'rejected' ? <><button className="offer-view-button" type="button" onClick={() => onViewOffer(offer.id)}>Ver oferta</button>{offer.proposalDecline ? <button className="offer-review-button" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setUndoingOffer(offer) }}>Desfazer recusa</button> : <button className="offer-review-button" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setUnrejectingOffer(offer) }}>Desfazer recusa</button>}<button className="offer-reason-button" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setReasonOfferId(offer.id) }}>Ver motivo</button></> : offer.status === 'accepted'
                  ? isMultiItem(offer) ? <><button className="offer-view-button" type="button" onClick={() => onViewOffer(offer.id)}>Ver oferta</button><button className="offer-review-button" type="button" onClick={() => itemOrderCodes(offer).length > 1 ? setChoosingOrders(offer) : onSelectOrder(itemOrderCodes(offer)[0])}>Ver OS ({itemOrderCodes(offer).length})</button>{pendingOfferItems(offer).length > 0 && <button className="offer-accept-button" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setAcceptingOffer(offer) }}>{pendingOfferItems(offer).length === 1 ? `Aceitar item ${offerItemList(offer).findIndex((item) => item.id === pendingOfferItems(offer)[0].id) + 1}` : 'Aceitar itens'}</button>}<button className="offer-reject-button" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setUnacceptingOffer(offer) }}>Desfazer aceite</button></>
                  : <><button className="offer-view-button" type="button" onClick={() => onViewOffer(offer.id)}>Ver oferta</button><button className="offer-review-button" type="button" onClick={() => onSelectOrder(offer.orderCode)}>Ver OS</button><button className="offer-reject-button" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setUnacceptingOffer(offer) }}>Desfazer aceite</button></>
                  : <>{savedProposal(offer) ? <button className="offer-review-button" type="button" onClick={() => window.dispatchEvent(new CustomEvent('gmac-proposal-open', { detail: offer.id }))}>Proposta salva</button> : <button className="offer-review-button" type="button" onClick={() => onSelectOffer(offer.id)}>Ver proposta</button>}{rejectable(offer) && <button className="offer-reject-button" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setRejectingOffer(offer) }}><X size={15} aria-hidden="true" />Recusar</button>}{offer.proposal && <button className="offer-accept-button" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setAcceptingOffer(offer) }}>✓ Aceitar Oferta</button>}{offer.status === 'review' && labelQuoteOffer(offer) && <button className="offer-accept-button" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setAcceptingOffer(offer) }}>✓ Abrir OS da etiqueta</button>}{offer.proposal && !offer.orderCode && <button className="offer-reject-button" type="button" onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setDecliningOffer(offer) }}><X size={15} aria-hidden="true" />Cliente recusou</button>}</>}
              </div>
            </div>)}
          </div>{filteredOffers.length === 0 && <div className="offers-empty">Nenhuma oferta cadastrada para os filtros informados.</div>}</div>
        </section>
      </main>
      {rejectingOffer && <RejectOfferModal offer={rejectingOffer} onConfirm={rejectOffer} onClose={() => setRejectingOffer(null)} />}
      {decliningOffer && <DeclineProposalModal offer={decliningOffer} onConfirm={(decline) => declineProposal(decliningOffer, decline)} onClose={() => setDecliningOffer(null)} />}
      {acceptingOffer && <AcceptOfferModal offer={acceptingOffer} onConfirm={(body) => apiRequest(`/api/offers/${acceptingOffer.id}/accept`, jsonOptions('POST', body))} onAccepted={onRefresh} onClose={() => setAcceptingOffer(null)} />}
      {unacceptingOffer && <UndoAcceptModal offer={unacceptingOffer} orderCode={unacceptingOffer.orderCode} several={isMultiItem(unacceptingOffer)} onConfirm={async (codes) => { await apiRequest(`/api/offers/${encodeURIComponent(unacceptingOffer.id)}/unaccept`, jsonOptions('POST', codes ? { orderCodes: codes } : {})); await onRefresh() }} onClose={() => setUnacceptingOffer(null)} />}
      {choosingOrders && <OfferOrdersModal offer={choosingOrders} onSelect={(code) => { setChoosingOrders(null); onSelectOrder(code) }} onClose={() => setChoosingOrders(null)} />}
      {analysingOffer && <AnalyseOfferModal offer={analysingOffer} onConfirm={(note) => changeAnalysis(analysingOffer, 'POST', note, `Oferta ${analysingOffer.code} colocada em análise`)} onClose={() => setAnalysingOffer(null)} />}
      {analysisOffer && <OfferAnalysisModal key={analysisOffer.id} offer={analysisOffer} onSave={(note) => changeAnalysis(analysisOffer, 'PUT', note)} onEnd={() => changeAnalysis(analysisOffer, 'DELETE', '', `Oferta ${analysisOffer.code} de volta para em aberto`)} onClose={() => setAnalysisId(null)} />}
      {takingOverOffer && <TakeOverOfferModal offer={takingOverOffer} onConfirm={async () => { await apiRequest(`/api/offers/${encodeURIComponent(takingOverOffer.id)}/take-over`, jsonOptions('POST', {})); await onRefresh(); onSelectOffer(takingOverOffer.id) }} onClose={() => setTakingOverOffer(null)} />}
      {unrejectingOffer && <UndoRejectModal offer={unrejectingOffer} onConfirm={async () => { await apiRequest(`/api/offers/${encodeURIComponent(unrejectingOffer.id)}/unreject`, jsonOptions('POST', {})); await onRefresh() }} onClose={() => setUnrejectingOffer(null)} />}
      {reasonOffer && <RejectionReasonModal key={reasonOffer.id} offer={reasonOffer} onSave={(text) => saveJustification(reasonOffer, text)} onClose={() => setReasonOfferId(null)} />}
      {undoingOffer && <UndoDeclineModal offer={undoingOffer} onConfirm={async () => { await apiRequest(`/api/offers/${encodeURIComponent(undoingOffer.id)}/undecline`, jsonOptions('POST', {})); await onRefresh() }} onClose={() => setUndoingOffer(null)} />}
      {manualOpen && <div className="modal-backdrop offer-modal-layer" onMouseDown={(event) => { if (event.target === event.currentTarget) setManualOpen(false) }}>
        <section className="offer-manual-modal" role="dialog" aria-modal="true" aria-labelledby="manual-offer-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="offer-modal-header"><div><span className="offers-kicker">Nova solicitação</span><h2 id="manual-offer-title">Inserir oferta</h2><p>Preencha os dados da solicitação de serviço.</p></div><button className="offer-modal-close" type="button" onClick={() => setManualOpen(false)} aria-label="Fechar formulário">×</button></div>
          <form onSubmit={addOffer}><div className="offer-form-grid">
            <label>CNPJ/CPF *<input value={manualForm.cnpj} onChange={(event) => changeManualDocument(event.target.value)} inputMode="numeric" placeholder="CNPJ ou CPF do cliente" required /></label>
            <label>Empresa *<ClientNameInput label="Empresa *" value={manualForm.company} documentValue={manualForm.cnpj} clients={clients} onChange={(value) => updateManualForm('company', value)} onSelect={(client) => setManualForm((current) => ({ ...current, company: client.name, cnpj: maskClientDocument(client.document) }))} required /></label>
            <RequesterListInput values={manualForm.requesters} client={manualClient} requesters={requesters} onChange={(value) => updateManualForm('requesters', value)} />
            <label>Comprador<RequesterNameInput label="Comprador" kind={contactKinds.buyers} who="quem compra o serviço" value={manualForm.buyer} client={manualClient} requesters={buyers} onChange={(value) => updateManualForm('buyer', value)} /></label>
            {/* Today by default; an earlier day is a retroactive entry. */}
            <label>Data da solicitação *<input type="date" value={manualForm.requestedAt} max={todayBahia()} onChange={(event) => updateManualForm('requestedAt', event.target.value)} required /></label>
            <ExecutionTermField value={manualForm.deadline} onChange={(value) => updateManualForm('deadline', value)} />
            {/* "Tratar como OS de etiqueta" (2026-12-05): a client without a label number, same flow as an etiqueta. A number
                already makes it one, so the box is checked and locked while there is a number. */}
            <div className="offer-label-cell">
              <label>Número da etiqueta<input value={manualForm.labelNumber} onChange={(event) => updateManualForm('labelNumber', event.target.value)} placeholder={manualForm.labelWithoutNumber && !manualForm.labelNumber.trim() ? 'Sem número' : 'Opcional'} /></label>
              <label className="offer-label-check"><input type="checkbox" checked={Boolean(manualForm.labelNumber.trim()) || manualForm.labelWithoutNumber} disabled={Boolean(manualForm.labelNumber.trim())} onChange={(event) => updateManualForm('labelWithoutNumber', event.target.checked)} /><span><strong>Tratar como OS de etiqueta</strong><small>{manualForm.labelNumber.trim() ? 'Com o número da etiqueta preenchido, a OS já é de etiqueta.' : 'Para o cliente sem número de etiqueta: a oferta não tem proposta, a OS abre direto e o orçamento é gerado no fim, com as horas e o material utilizados.'}</small></span></label>
            </div>
            <ProposalDeadlineField value={manualForm.proposalDeadline} requestedDay={manualForm.requestedAt || todayBahia()} onChange={(value) => updateManualForm('proposalDeadline', value)} />
            {/* Título da oferta (2026-12-16, server/offerItems.js): the name of the whole request, with the items below it. */}
            <label className="offer-form-field--full">Título da oferta *<input className="upper-input" value={manualForm.title} onChange={(event) => updateManualForm('title', event.target.value)} maxLength={160} required /></label>
            <label className="offer-form-field--full">Descrição da oferta *<textarea className="upper-input" value={manualForm.description} onChange={(event) => updateManualForm('description', event.target.value)} rows="4" maxLength={5000} required /></label>
            {/* Vários itens numa cotação (2026-12-05): the first item is the peça/serviço and the quantity of the offer itself, the
                others are each one a line of the proposal with its own OS (server/offerItems.js). */}
            <ItemsFields first={{ service: manualForm.service, quantity: manualForm.quantity, quantityUnit: manualForm.quantityUnit, quantityPending: manualForm.quantityPending, description: manualForm.itemDescription, attachments: manualForm.itemAttachments }} onFirst={(field, value) => updateManualForm({ description: 'itemDescription', attachments: 'itemAttachments' }[field] || field, value)} items={manualForm.items} onChange={(items) => updateManualForm('items', items)} pieces={pieces} blocked={singleItemReason({ cnpj: manualForm.cnpj, labelNumber: manualForm.labelNumber, labelWithoutNumber: manualForm.labelWithoutNumber })} />
            <FilesField className="offer-form-field--full offer-attachment-field" label="Anexos da oferta" hint={manualForm.items.length ? 'Valem para todos os itens' : ''} files={manualForm.attachments} onChange={(files) => updateManualForm('attachments', files)} />
            <label className="offer-form-field--full offer-open-check"><input type="checkbox" checked={manualForm.open} onChange={(event) => updateManualForm('open', event.target.checked)} /><span><strong>Deixar oferta em aberto e notificar</strong><small>A oferta fica na lista sem ninguém criando, como as do site: quem abrir primeiro assume. Os demais recebem um aviso no sino.</small></span></label>
          </div>{error && <p className="workflow-error" role="alert">{error}</p>}<div className="offer-modal-actions"><button className="offer-modal-cancel" type="button" onClick={() => setManualOpen(false)}>Cancelar</button><button className="manual-offer-button" type="submit" disabled={saving}>{saving ? 'Salvando...' : 'Adicionar solicitação'}</button></div></form>
        </section>
      </div>}
      {requesterNotice && <p className="app-toast" role="status"><CircleCheck size={16} aria-hidden="true" />{requesterNotice}</p>}
    </div>
  )
}
// How long this piece took the other times, from the OS to its completion (average and last time). New pieces show nothing.
const daysText = (days) => days < 1 ? `${Math.max(1, Math.round(days * 24))} ${Math.round(days * 24) <= 1 ? 'hora' : 'horas'}` : `${String(Math.round(days * 10) / 10).replace('.', ',')} ${Math.round(days * 10) / 10 === 1 ? 'dia' : 'dias'}`
function PieceLeadTime({ offer }) {
  const [item, setItem] = useState(null)
  useEffect(() => {
    let active = true
    setItem(null)
    const query = new URLSearchParams({ name: offer.service, offerId: offer.id })
    apiRequest(`/api/pieces/lead-time?${query}`).then((data) => { if (active) setItem(data.item) }).catch(() => {})
    return () => { active = false }
  }, [offer.id, offer.service])
  if (!item) return null
  return <div className="offer-lead-time"><Clock3 size={18} aria-hidden="true" /><div><small>Tempo para ficar pronta</small><strong>Em média {daysText(item.averageDays)}</strong><span>{item.count === 1 ? `Feita 1 vez · ${item.lastCode}` : `Média de ${item.count} vezes · última: ${daysText(item.lastDays)} (${item.lastCode})`}</span></div></div>
}

// Process settings of the offer and its two texts: the Descrição da oferta, the same typed when it was created, and the
// Descrição do item, only of the item being edited.
const offerKind = (offer) => offerServiceChoices(offer).kind
const offerDetails = (resources, texts) => ({ ...serviceDetails(resources), urgency: serviceChoices(resources).urgency, serviceLocation: serviceChoices(resources).serviceLocation, description: serviceDescriptionText(texts?.description, resources?.serviceDescription), itemDescription: texts?.itemDescription || '' })

// Vários itens numa cotação (2026-12-05, server/offerItems.js): the details show one item at a time, chosen in "Itens da
// oferta"; each item has its own stages, materials and labor. An offer of one item shows as before (with "+ Adicionar item").
function OfferDetailsV2(props) {
  const { offer: fullOffer, onRefresh } = props
  // "Criando oferta" in real time: only the person creating it tells the server they are here.
  const currentUser = useContext(AdminIdentityContext)
  useOfferPresence(fullOffer?.id, isCreating(fullOffer) && fullOffer?.editingBy?.id != null && currentUser?.id != null && String(fullOffer.editingBy.id) === String(currentUser.id))
  const [choice, setChoice] = useState(null), [adding, setAdding] = useState(false), [removing, setRemoving] = useState(null), [pieces, setPieces] = useState([])
  const [guarded, quoteDialog] = useQuoteDiscard()
  const itemId = choice?.offerId === fullOffer?.id && offerItemList(fullOffer).some((item) => item.id === choice.itemId) ? choice.itemId : MAIN_ITEM
  const offer = fullOffer && isMultiItem(fullOffer) ? itemView(fullOffer, itemId) : fullOffer
  useEffect(() => { if (adding) apiRequest('/api/pieces').then((data) => setPieces(data.items || [])).catch(() => setPieces([])) }, [adding])
  async function addItem({ attachments, ...item }) {
    const { item: saved } = await guarded((choice) => apiRequest(withQuoteChoice(`/api/offers/${encodeURIComponent(fullOffer.id)}/items`, choice), jsonOptions('POST', item)))
    const added = saved.extraItems?.at(-1)
    // The item is already on the offer: a file that fails is said in its details, without adding the item again.
    const failed = added ? await sendFiles(attachments.map((file) => [file, added.id]), (file, itemId) => uploadOfferAttachment(saved.id, file, itemId)) : []
    if (added) await applyPieceSuggestion({ ...added, id: saved.id }, added.id).catch(() => {})
    await onRefresh()
    if (added) setChoice({ offerId: fullOffer.id, itemId: added.id, notice: failed.length ? `Item adicionado, mas não foi possível anexar: ${failed.join(', ')}. Anexe novamente em “Anexos do item”.` : '' })
  }
  async function removeItem() {
    await guarded((choice) => apiRequest(withQuoteChoice(`/api/offers/${encodeURIComponent(fullOffer.id)}/items/${encodeURIComponent(removing.item.id)}`, choice), { method: 'DELETE' }))
    setChoice(null)
    await onRefresh()
  }
  const strip = fullOffer && <OfferItemsStrip offer={fullOffer} selectedId={itemId} onSelect={(id) => setChoice({ offerId: fullOffer.id, itemId: id })} onAdd={() => setAdding(true)} onRemove={(item, index) => setRemoving({ item, index })} addBlocked={singleItemReason({ ...fullOffer, contract: contractOf(fullOffer) })} />
  return <>
    <OfferItemDetails key={itemId} {...props} offer={offer} fullOffer={fullOffer} itemId={itemId} itemsStrip={strip} openingNotice={choice?.itemId === itemId ? choice.notice : ''} />
    {adding && <AddOfferItemModal offer={fullOffer} pieces={pieces} onConfirm={addItem} onClose={() => setAdding(false)} />}
    {removing && <RemoveOfferItemModal offer={fullOffer} item={removing.item} index={removing.index} onConfirm={removeItem} onClose={() => setRemoving(null)} />}
    {quoteDialog}
  </>
}

function OfferItemDetails({ collapsed, onToggle, activeNav, onNavigate, onLogout, tabs, onCloseTab, onReorderTabs, offer, fullOffer = offer, itemId = MAIN_ITEM, itemsStrip = null, openingNotice = '', onRefresh, onSelectOrder, onViewHistory }) {
  const cityOf = useClientCity()
  // An accepted offer is closed for editing; with several items, also the item that was not approved (it has no OS).
  const several = Boolean(fullOffer && isMultiItem(fullOffer))
  const locked = several ? offerLocked(fullOffer) : Boolean(offer?.orderCode)
  const itemQuery = itemIdOf(itemId) === MAIN_ITEM ? '' : `?item=${encodeURIComponent(itemId)}`
  const [laborServices, setLaborServices] = useState([])
  const [inventory, setInventory] = useState([])
  const [machines, setMachines] = useState([])
  const [materials, setMaterials] = useState(offer?.resources?.materials || [])
  const [stages, setStages] = useState(offer?.resources?.stages ?? offer?.proposal?.stages ?? [])
  // Nestlé and etiquetas of the Belgo (server/contractTables.js): the stages and materials come from the client's sheet.
  const sheet = contractOf(offer)
  const [stageLayout, setStageLayout] = useState(() => readStageLayout({ ...offer?.resources, stages: offer?.resources?.stages ?? offer?.proposal?.stages ?? [] }, contractOf(offer)))
  const [kind, setKind] = useState(offerKind(offer))
  const [details, setDetails] = useState(() => offerDetails(offer?.resources, offer))
  const [stageTimes, setStageTimes] = useState(offer?.resources?.stageTimes || {})
  const [entryMode, setEntryMode] = useState(() => currentEntryMode(offer?.resources))
  const [stageTimesPerPiece, setStageTimesPerPiece] = useState(offer?.resources?.stageTimesPerPiece || {})
  const [editingInfo, setEditingInfo] = useState(false), [infoNotice, setInfoNotice] = useState(''), [resourcesVersion, setResourcesVersion] = useState(0)
  const [showingAnalysis, setShowingAnalysis] = useState(false)
  const [discarding, setDiscarding] = useState(false), [openingLabel, setOpeningLabel] = useState(false), [askingQuantity, setAskingQuantity] = useState(false), [rejecting, setRejecting] = useState(false)
  useEffect(() => {
    if (!infoNotice) return undefined
    const timer = setTimeout(() => setInfoNotice(''), 6000)
    return () => clearTimeout(timer)
  }, [infoNotice])
  const perPiece = entryMode === 'piece'
  const [stageResources, setStageResources] = useState(offer?.resources?.stageResources || {})
  const [pieceHistory, setPieceHistory] = useState(null)
  const [materialFormOpen, setMaterialFormOpen] = useState(false)
  const [materialForm, setMaterialForm] = useState({ name: '', detail: '', unit: 'kg', quantity: '', unitPrice: '' })
  // The row being edited in the material form (null: the form adds a new row).
  const [editingMaterialId, setEditingMaterialId] = useState(null)
  const [laborEntries, setLaborEntries] = useState(offer?.resources?.laborEntries || [])
  const [materialSuggestionsOpen, setMaterialSuggestionsOpen] = useState(false)
  const [attachmentError, setAttachmentError] = useState(openingNotice || '')
  // Tipo, Tipo de proposta and Tipo de serviço not chosen when "Fazer proposta" was clicked: they turn red until chosen.
  const [requiredShown, setRequiredShown] = useState(false)
  const [saving, setSaving] = useState(false)
  const resourceDraft = useRef({ materials, laborEntries, stages, stageLayout, kind, ...details, stageTimes, stageResources, entryMode, stageTimesPerPiece })
  const persistedResources = useRef(resourceDraft.current)
  const saveQueue = useRef(Promise.resolve())
  // A change in the price of an offer with its quote generated is confirmed first (src/QuoteStatus.jsx).
  const [guarded, quoteDialog] = useQuoteDiscard()
  const pendingSaves = useRef(0)
  const activeOfferId = useRef(offer?.id)
  activeOfferId.current = offer?.id

  useEffect(() => {
    setMaterials(offer?.resources?.materials || [])
    setLaborEntries(offer?.resources?.laborEntries || [])
    setStages(offer?.resources?.stages ?? offer?.proposal?.stages ?? [])
    setStageLayout(readStageLayout({ ...offer?.resources, stages: offer?.resources?.stages ?? offer?.proposal?.stages ?? [] }, contractOf(offer)))
    setKind(offerKind(offer))
    setDetails(offerDetails(offer?.resources, offer))
    setStageTimes(offer?.resources?.stageTimes || {})
    setEntryMode(currentEntryMode(offer?.resources))
    setStageTimesPerPiece(offer?.resources?.stageTimesPerPiece || {})
    setStageResources(offer?.resources?.stageResources || {})
    resourceDraft.current = {
      materials: offer?.resources?.materials || [],
      laborEntries: offer?.resources?.laborEntries || [],
      stages: offer?.resources?.stages ?? offer?.proposal?.stages ?? [],
      stageLayout: readStageLayout({ ...offer?.resources, stages: offer?.resources?.stages ?? offer?.proposal?.stages ?? [] }, contractOf(offer)),
      kind: offerKind(offer),
      ...offerDetails(offer?.resources, offer),
      stageTimes: offer?.resources?.stageTimes || {},
      stageResources: offer?.resources?.stageResources || {},
      entryMode: currentEntryMode(offer?.resources),
      stageTimesPerPiece: offer?.resources?.stageTimesPerPiece || {},
    }
    persistedResources.current = resourceDraft.current
    // A row being edited belongs to the offer that was open.
    setEditingMaterialId(null)
    setMaterialFormOpen(false)
  }, [offer?.id, resourcesVersion, sheet])
  useEffect(() => { setRequiredShown(false) }, [offer?.id])
  // Changed in another item of the offer, the Descrição da oferta follows here, unless it is being typed.
  useEffect(() => {
    const description = offerDetails(offer?.resources, offer).description, before = persistedResources.current.description
    if (pendingSaves.current || description === before || resourceDraft.current.description !== before) return
    persistedResources.current = { ...persistedResources.current, description }
    resourceDraft.current = { ...resourceDraft.current, description }
    setDetails((current) => ({ ...current, description }))
  }, [offer?.description])

  const [sheetTable, setSheetTable] = useState(null)
  useEffect(() => {
    setSheetTable(null)
    if (!sheet) return undefined
    let active = true
    apiRequest('/api/proposal-settings').then((data) => { if (active) setSheetTable(data.settings?.tables?.[sheet] || null) }).catch((error) => { if (active) setAttachmentError(error.message) })
    return () => { active = false }
  }, [sheet, offer?.id])
  const sheetMaterial = (id) => sheetTable?.materials?.find((row) => row.id === id) || null
  const sheetLabor = (code) => stageContract(code) === sheet ? sheetTable?.labor?.find((row) => row.id === stageContractRow(code)) || null : null
  const sheetRates = Object.fromEntries(stageLayout.flatMap((entry) => entry.stages).map((code) => [code, sheetLabor(code)?.normal]).filter(([, rate]) => rate != null))
  // What the client's sheet charges for the stages (hours at the normal rate) and the materials chosen from it.
  const sheetTotal = !sheet ? null : laborEntries.reduce((total, entry) => total + (Number(entry.hours) || 0) * (Number(sheetLabor(entry.stageCode)?.normal) || 0), 0) + materials.reduce((total, material) => total + (Number(material.quantity) || 0) * (Number(sheetMaterial(material.contractRow)?.price) || 0), 0)

  // An offer that arrives empty (for example, from the website) of a piece made before can be filled with its history.
  const emptyResources = !locked && !(offer?.resources?.materials?.length) && !(offer?.resources?.stages?.length)
  useEffect(() => {
    setPieceHistory(null)
    if (!offer || !emptyResources) return undefined
    let active = true
    const query = new URLSearchParams({ name: offer.service, quantity: String(offer.quantity), offerId: offer.id })
    apiRequest(`/api/pieces/suggestion?${query}`).then(({ item }) => { if (active) setPieceHistory(item) }).catch(() => {})
    return () => { active = false }
  }, [offer?.id, emptyResources])

  useEffect(() => {
    let active = true
    // Cache no navegador para os menus de máquina/serviço da oferta abrirem na hora; a rede confirma em seguida.
    cachedResource('/machines', (data) => { if (active) setMachines(data.items) }).catch(() => {})
    cachedResource('/labor-services', (data) => { if (active) setLaborServices(data.items) }).catch(() => {})
    loadOverviewInventory().then((data) => {
      if (active && Array.isArray(data.items)) setInventory(data.items)
    }).catch(() => {})
    return () => { active = false }
  }, [])

  const matchingInventory = inventory.filter((item) => {
    const query = normalizeSearch(materialForm.name)
    return !query || normalizeSearch(item.name).includes(query)
  })
  const toNumber = (value) => {
    const text = String(value ?? '').trim()
    return Number(text.includes(',') ? text.replace(/\./g, '').replace(',', '.') : text) || 0
  }
  const formatMoney = (value) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  const materialsTotal = materials.reduce((total, material) => total + material.quantity * material.unitPrice, 0)
  const checkedMaterials = materialsStock(materials, inventory)
  const laborTotal = laborEntries.reduce((total, entry) => total + entry.hours * entry.hourlyRate, 0)
  // Sector of the machine or service as registered today; entries keep only its id.
  const laborSector = (entry) => (entry.type === 'machine' ? machines.find((item) => String(item.id) === String(entry.machineId)) : laborServices.find((item) => String(item.id) === String(entry.laborServiceId)))?.sector || '—'

  async function saveResources(changes = {}) {
    if (!offer || locked) return false
    const offerId = offer.id
    const draft = withEntryMode({ ...resourceDraft.current, ...changes }, offer.quantity)
    draft.materials = materialsStock(draft.materials, inventory)
    resourceDraft.current = draft
    pendingSaves.current += 1
    setSaving(true)
    setAttachmentError('')
    // Serialize snapshots so rapid stage/type changes cannot overwrite newer choices.
    const task = saveQueue.current.then(async () => {
      try {
        // The Descrição da oferta is the same in every item: it is sent only when changed here, so an older copy of it never
        // goes back over what was typed in another item.
        const { description, ...rest } = draft
        const { item } = await guarded((choice) => apiRequest(withQuoteChoice(`/api/offers/${offerId}/resources${itemQuery}`, choice), jsonOptions('PUT', description === persistedResources.current.description ? rest : draft)))
        const saved = { ...item.resources, description: item.description, itemDescription: item.itemDescription || '' }
        if (activeOfferId.current === offerId) persistedResources.current = saved
        if (activeOfferId.current === offerId && resourceDraft.current === draft) {
          setAttachmentError('')
          resourceDraft.current = saved
          setMaterials(item.resources.materials)
          setLaborEntries(item.resources.laborEntries)
          setStages(item.resources.stages)
          setStageLayout(readStageLayout(item.resources, contractOf(item)))
          setKind(item.resources.kind)
          setDetails(offerDetails(item.resources, item))
          setStageTimes(item.resources.stageTimes || {})
          setEntryMode(currentEntryMode(item.resources))
          setStageTimesPerPiece(item.resources.stageTimesPerPiece || {})
          setStageResources(item.resources.stageResources || {})
        }
        await onRefresh()
        return true
      } catch (error) {
        if (activeOfferId.current === offerId && resourceDraft.current === draft) {
          resourceDraft.current = persistedResources.current
          setMaterials(persistedResources.current.materials)
          setLaborEntries(persistedResources.current.laborEntries)
          setStages(persistedResources.current.stages)
          setStageLayout(readStageLayout(persistedResources.current, contractOf(offer)))
          setKind(persistedResources.current.kind)
          setDetails(offerDetails(persistedResources.current, persistedResources.current))
          setStageTimes(persistedResources.current.stageTimes || {})
          setEntryMode(currentEntryMode(persistedResources.current))
          setStageTimesPerPiece(persistedResources.current.stageTimesPerPiece || {})
          setStageResources(persistedResources.current.stageResources || {})
        }
        if (activeOfferId.current === offerId) error.quoteKept ? setInfoNotice(error.message) : setAttachmentError(error.message)
        return false
      } finally {
        pendingSaves.current -= 1
        if (!pendingSaves.current) setSaving(false)
      }
    })
    saveQueue.current = task
    return task
  }

  function updateMaterial(field, value) {
    setMaterialForm((current) => ({ ...current, [field]: value }))
  }

  // A material line of the client's sheet: its description, unit and price (the price can still be changed).
  function selectSheetMaterial(id) {
    const row = sheetMaterial(id)
    setMaterialForm((current) => row ? { ...current, name: row.description, contractRow: row.id, inventoryId: null, unit: contractMaterialUnit(row.unit), unitPrice: String(row.price ?? '') } : { ...current, name: '', contractRow: null, inventoryId: null })
  }

  function selectInventoryMaterial(value, selectedItem) {
    const inventoryItem = selectedItem || findInventoryMaterial({ name: value }, inventory)
    setMaterialForm((current) => ({
      ...current,
      name: inventoryItem?.name || value,
      inventoryId: inventoryItem?.id ?? null,
      unit: inventoryItem ? materialUnit(inventoryItem.unit) : current.inventoryId != null ? 'kg' : current.unit,
      // The specification belongs to this line (the measures for this job), never to the stock item.
      unitPrice: inventoryItem ? String(inventoryItem.unitPrice || 0) : current.inventoryId != null ? '' : current.unitPrice,
    }))
  }

  async function addMaterial(event) {
    event.preventDefault()
    const quantity = toNumber(materialForm.quantity)
    const unitPrice = toNumber(materialForm.unitPrice)
    if (!materialForm.name.trim() || quantity <= 0) return
    const unit = materialUnit(materialForm.unit)
    if (!perPiece && wholeUnit(unit) && !Number.isInteger(quantity)) return setAttachmentError('Material contado por unidade aceita só quantidades inteiras.')
    const changes = { ...materialForm, unit, name: materialForm.name.trim(), unitPrice, ...(perPiece ? { quantityPerPiece: quantity, quantity: materialTotal(quantity, offer.quantity, unit) } : { quantity }) }
    const next = editingMaterialId != null ? materials.map((material) => material.id === editingMaterialId ? { ...material, ...changes } : material) : [...materials, { ...changes, id: newId(), icon: '▰', requestedAt: new Date().toISOString() }]
    if (!await saveResources({ materials: next })) return
    closeMaterialForm()
  }

  function closeMaterialForm() {
    setMaterialForm({ name: '', detail: '', unit: 'kg', quantity: '', unitPrice: '' })
    setEditingMaterialId(null)
    setMaterialFormOpen(false)
  }

  // Opens the material form with the row filled in; saving replaces the row instead of adding another one.
  function editMaterial(material) {
    setMaterialForm({ name: material.name, detail: material.detail || '', unit: materialUnit(material.unit), quantity: String(perPiece ? material.quantityPerPiece ?? Math.round(material.quantity / (Number(offer.quantity) || 1) * 10000) / 10000 : material.quantity), unitPrice: String(material.unitPrice ?? ''), inventoryId: material.inventoryId ?? null, ...(material.contractRow ? { contractRow: material.contractRow } : {}) })
    setEditingMaterialId(material.id)
    setMaterialFormOpen(true)
    window.requestAnimationFrame(() => document.querySelector('.offer-inline-form:not(.offer-labor-form)')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
  }

  function removeMaterial(id) {
    if (id === editingMaterialId) closeMaterialForm()
    saveResources({ materials: materials.filter((material) => material.id !== id) })
  }

  // A checked stage comes with its default machine or service (Etapas); the planner can still change it. It enters at the end
  // of the order of execution; unchecking takes out every passage of the stage ("· 2ª vez"...).
  function toggleStage(stage) {
    const currentStages = resourceDraft.current.stages
    const adding = !currentStages.includes(stage)
    const nextStages = adding ? [...currentStages, stage] : currentStages.filter((key) => baseStageCode(key) !== stage)
    setStages(nextStages)
    const preset = adding && !resourceDraft.current.stageResources?.[stage] && defaultStageResource(stage, { machines, laborServices })
    if (!preset) return saveResources({ stages: nextStages })
    const nextResources = { ...resourceDraft.current.stageResources, [stage]: preset }
    setStageResources(nextResources)
    saveResources({ stages: nextStages, stageResources: nextResources })
  }

  // Per piece or for the whole order: the totals are kept, so nothing is multiplied twice.
  function changeEntryMode(mode) {
    if (mode === entryMode) return
    const next = switchEntryMode(resourceDraft.current, mode, offer.quantity)
    closeMaterialForm()
    setEntryMode(mode)
    setMaterials(next.materials)
    setStageTimes(next.stageTimes || {})
    setStageTimesPerPiece(next.stageTimesPerPiece || {})
    resourceDraft.current = next
    saveResources()
  }

  // Planned time of a stage, in minutes, for one piece or for the whole OS; empty removes the target.
  function changeStageTime(code, minutes) {
    const field = perPiece ? 'stageTimesPerPiece' : 'stageTimes'
    const next = { ...resourceDraft.current[field] }
    if (minutes) next[code] = minutes
    else delete next[code]
    if (perPiece) {
      setStageTimesPerPiece(next)
      saveResources({ stageTimesPerPiece: next })
      return
    }
    setStageTimes(next)
    saveResources({ stageTimes: next })
  }

  // Machine or labor service planned for a stage; empty removes it.
  function changeStageResource(code, choice) {
    const next = { ...resourceDraft.current.stageResources }
    if (choice) next[code] = choice
    else delete next[code]
    setStageResources(next)
    saveResources({ stageResources: next })
  }

  function reorderStages(nextStages) {
    setStages(nextStages)
    saveResources({ stages: nextStages })
  }

  // The piece goes back to a stage: a new passage at the end of the order, with the machine of the stage and no time (the
  // time of each passage is its own, so nothing is doubled without being typed).
  function repeatStage(code) {
    const current = resourceDraft.current
    const added = nextPassageCode(current.stages, code)
    const nextStages = [...current.stages, added]
    const nextResources = { ...current.stageResources }
    if (current.stageResources?.[code]) nextResources[added] = current.stageResources[code]
    else delete nextResources[added]
    const field = perPiece ? 'stageTimesPerPiece' : 'stageTimes'
    const nextTimes = { ...current[field] }
    delete nextTimes[added]
    setStages(nextStages)
    setStageResources(nextResources)
    if (perPiece) setStageTimesPerPiece(nextTimes)
    else setStageTimes(nextTimes)
    saveResources({ stages: nextStages, stageResources: nextResources, [field]: nextTimes })
  }

  // Only the last passage of a stage is removed (the order of execution offers the ✕ only on it).
  function removePassage(code) {
    const nextStages = resourceDraft.current.stages.filter((key) => key !== code)
    setStages(nextStages)
    saveResources({ stages: nextStages })
  }

  function selectKind(nextKind) {
    setKind(nextKind)
    saveResources({ kind: nextKind })
  }

  function updateDetails(field, value, persist = true) {
    setDetails((current) => ({ ...current, [field]: value }))
    if (persist) saveResources({ [field]: value })
    else resourceDraft.current = { ...resourceDraft.current, [field]: value }
  }

  // Labor comes from the stages (time and machine or service of each one); only an older hand-typed row can be removed.
  function removeLabor(id) {
    saveResources({ laborEntries: laborEntries.filter((entry) => entry.id !== id) })
  }

  async function addAttachment(event) {
    const file = event.target.files?.[0]
    if (!file || !offer) return
    setAttachmentError('')
    try {
      await uploadOfferAttachment(offer.id, file)
      await onRefresh()
    } catch (error) {
      setAttachmentError(error.message)
    }
    event.target.value = ''
  }

  // An etiqueta (number of label, no proposal) opens its OS without proposal; the quote is made when the service is done.
  const labelOffer = offer && labelQuoteOffer(offer)
  async function goToProposal() {
    if (!offer) return
    // The required choices still missing turn red (2026-12-22), whatever the message below says first.
    setRequiredShown(Boolean(serviceChoicesProblem(resourceDraft.current)))
    if (!stages.length) {
      setAttachmentError(labelOffer ? 'Selecione pelo menos uma etapa do serviço antes de abrir a OS.' : 'Selecione pelo menos uma etapa do serviço antes de fazer a proposta.')
      return
    }
    // Each stage goes to the tablet with its time and its machine or service: both are filled before the proposal.
    const problem = stagePlanProblem(stages, resourceDraft.current)
    if (problem) {
      setAttachmentError(`${problem} Preencha ao lado de cada etapa, em Etapas do serviço.`)
      return
    }
    // Tipo, Tipo de proposta and Tipo de serviço come unchecked: each one is chosen before the proposal.
    const choice = serviceChoicesProblem(resourceDraft.current)
    if (choice) {
      setAttachmentError(choice)
      return
    }
    // "Fazer proposta" only with every item filled (the "Falta preencher" of Itens da oferta).
    const missing = several ? offerItemList(fullOffer).map((item, index) => ({ item, index })).find(({ item }) => item.id !== itemId && !itemFilled(item)) : null
    if (missing) {
      const itemStages = missing.item.resources?.stages || [], planned = itemStages.length > 0 && !stagePlanProblem(itemStages, missing.item.resources)
      setAttachmentError(planned ? `Item ${missing.index + 1} (${upper(missing.item.service)}): ${serviceChoicesProblem(missing.item.resources)}` : `Preencha o item ${missing.index + 1} (${upper(missing.item.service)}) antes de fazer a proposta: as etapas, com o tempo e a máquina ou o serviço de cada uma.`)
      return
    }
    if (!(await saveResources())) return
    // Inserted "Sem quantidade definida": the quantity comes first (the dialog then goes on from here). With several items,
    // every item still "a definir" is asked in the same dialog.
    if (hasPendingQuantity(fullOffer)) return setAskingQuantity(true)
    await proceedToProposal()
  }

  async function confirmQuantity(body) {
    await apiRequest(`/api/offers/${encodeURIComponent(offer.id)}/quantity`, jsonOptions('PUT', body))
    await onRefresh()
    setAskingQuantity(false)
    await proceedToProposal()
  }

  async function proceedToProposal() {
    // The data of an offer being created are finished here: from now on it is on the list for everybody.
    if (isCreating(offer)) {
      try {
        await apiRequest(`/api/offers/${encodeURIComponent(offer.id)}/finish`, jsonOptions('POST', {}))
        await onRefresh()
      } catch (error) {
        setAttachmentError(error.message)
        return
      }
    }
    if (labelOffer) return setOpeningLabel(true)
    onNavigate('Fazer proposta')
  }

  // Another quote was chosen, or the system took the data of the quote: the form shows what the offer has now.
  async function quoteChanged() {
    await onRefresh()
    setResourcesVersion((value) => value + 1)
  }
  async function quoteAgain(number) {
    setQuoteIntent(offer.id, number)
    await goToProposal()
  }

  async function discardOffer() {
    await apiRequest(`/api/offers/${encodeURIComponent(offer.id)}`, { method: 'DELETE' })
    await onRefresh().catch(() => {})
    onNavigate('Ofertas e serviços')
  }

  // The class of a required choice: red while it is missing after "Fazer proposta" was clicked.
  const choiceMissing = (value) => requiredShown && value == null ? 'offer-choice-missing' : undefined

  if (!offer) return <div className="dashboard-shell offer-details-shell"><Sidebar collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} /><main className="offer-details-main"><WorkspaceTabs tabs={tabs} activeNav={activeNav} onNavigate={onNavigate} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} /><p>Selecione uma oferta na lista para ver os detalhes.</p><button type="button" onClick={() => onNavigate('Ofertas e serviços')}>Voltar às ofertas</button></main></div>

  return (
    <div className="dashboard-shell offer-details-shell">
      <Sidebar collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} />
      <main className="offer-details-main">
        <WorkspaceTabs tabs={tabs} activeNav={activeNav} onNavigate={onNavigate} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} />
        <div className="offer-details-header"><button className="offer-back-button" type="button" onClick={() => onNavigate('Ofertas e serviços')} aria-label="Voltar para ofertas"><ArrowLeft size={24} aria-hidden="true" /></button><h1>Detalhes da oferta <span className="offer-details-code">{offer.code}</span></h1>{isCreating(offer) && !inAnalysis(fullOffer) && (offer.openForTeam && !offer.editingBy
          ? <span className="offer-details-creating" title="Oferta em aberto: quem abrir primeiro pela lista assume a oferta"><Icon name="edit" />Em aberto · Aguardando responsável</span>
          : <span className="offer-details-creating" title="Só depois de clicar em Fazer proposta a oferta fica disponível na lista para todos"><Icon name="edit" />Criando oferta{offer.editingBy?.name ? ` · ${offer.editingBy.name}` : ''}</span>)}<OfferHistoryButton onClick={onViewHistory} /></div>
        <OfferAnalysisStrip offer={fullOffer} onOpen={() => setShowingAnalysis(true)} />
        <QuoteStatusNote offer={fullOffer} onChanged={quoteChanged} onAgain={quoteAgain} />
        {itemsStrip}
        <div className="offer-details-board"><div className="offer-details-grid">
          <section className="offer-information-card"><div className="offer-information-heading"><span className="offer-details-section-title">Informações do serviço</span>{locked ? <small>{offer.orderCode ? `Oferta aceita: corrija pela ${offer.orderCode}` : 'Item não aprovado: aceite pela lista de ofertas'}</small> : offer.status !== 'rejected' && <button className="offer-information-edit" type="button" onClick={() => setEditingInfo(true)}><Pencil size={14} aria-hidden="true" />Editar</button>}</div>{hasOwnTitle(offer) ? <><h2>{upper(offer.title)}</h2><p className="offer-title-item">{upper(offer.service)}{several && <span className="offer-item-badge">Item {offer.itemIndex + 1} de {offer.itemCount}</span>}</p></> : <h2>{upper(offer.service)}{several && <span className="offer-item-badge">Item {offer.itemIndex + 1} de {offer.itemCount}</span>}</h2>}<p className="offer-details-description">{upper(offer.description)}</p>{offer.itemDescription && <div className="offer-detail-text offer-detail-item"><h3>{several ? `Descrição do item ${offer.itemIndex + 1}` : 'Descrição do item'}</h3><p className="offer-detail-notes">{upper(offer.itemDescription)}</p></div>}<div className="offer-detail-facts"><div><span>▥</span><small>Cliente solicitante</small><strong>{upper(offer.company)}</strong>{cityOf(offer.cnpj) && <em>{upper(cityOf(offer.cnpj))}</em>}<em>{documentKind(offer.cnpj)}: {offer.cnpj}</em>{offer.requester && <em>{requestersLabel(offerRequesterNames(offer).length)}: {upper(offer.requester)}</em>}{offer.buyer && <em>Comprador: {upper(offer.buyer)}</em>}</div><div><span>▣</span><small>Data da solicitação</small><strong>{displayDate(requestDay(offer.requestedAt))}</strong></div><div><span>◇</span><small>Quantidade solicitada</small><strong>{quantityText(offer)}</strong></div><div><span>◷</span><small>{isDay(offer.deadline) ? 'Prazo solicitado pelo cliente' : 'Prazo de execução'}</small><strong>{termText(offer.deadline) || 'Não informado'}</strong><DesiredDate offer={offer} as="em" /></div></div><PieceLeadTime offer={offer} /><div className="offer-detail-text"><h3>Número da etiqueta</h3><p>{upper(offer.labelNumber) || 'Não informado'}</p></div><ProposalDeadlineDetail offer={offer} />{offer.notes && <div className="offer-detail-text"><h3>Observação</h3><p className="offer-detail-notes">{upper(offer.notes)}</p></div>}<OfferAttachments offer={fullOffer} itemId={itemId} onUpload={(file, item) => uploadOfferAttachment(offer.id, file, item)} onChanged={onRefresh} />{offer.proposal && <div className="offer-detail-text"><h3>Proposta gerada</h3><p><DownloadLink url={`/api/offers/${offer.id}/proposal.pdf`} name={`proposta-${offer.code}.pdf`}>Baixar PDF da proposta</DownloadLink></p></div>}{(offer.proposal || offer.proposalEmails?.length > 0) && <ProposalEmailHistory offer={offer} />}</section>
          <section className="offer-materials-card offer-resources-card">
            <fieldset className="offer-resource-fields" disabled={locked}>
            <EntryModeChoice value={entryMode} onChange={changeEntryMode} />
            <div className="offer-resource-heading"><div><span className="offer-details-section-title">Materiais necessários</span><p>{perPiece ? `Informe a quantidade de uma peça, em quilos (kg), em metros (m), em unidades (un) ou em conjuntos (cj). ${quantityPending(offer) ? 'Quantidade a definir: o total fica para 1 peça e é recalculado quando a quantidade for informada.' : `O total é calculado para as ${offer.quantity} ${Number(offer.quantity) === 1 ? 'peça' : 'peças'} do pedido.`}` : 'Adicione os materiais e informe a quantidade, em quilos (kg), em metros (m), em unidades (un) ou em conjuntos (cj).'}</p></div><button className="offer-add-resource-button" type="button" onClick={() => { if (editingMaterialId == null && materialFormOpen) return closeMaterialForm(); closeMaterialForm(); setMaterialFormOpen(true) }}><Icon name="plus" />Adicionar material</button></div>
            {materialFormOpen && <form className="offer-inline-form" onSubmit={addMaterial} aria-label={editingMaterialId != null ? 'Editar material' : 'Adicionar material'}>
              {sheet ? <label>Material da planilha *<select value={materialForm.contractRow || ''} onChange={(event) => selectSheetMaterial(event.target.value)} required aria-label="Material da planilha"><option value="">{sheetTable ? 'Escolha o material da planilha' : 'Carregando a planilha...'}</option>{(sheetTable?.materials || []).map((row, index) => <option key={row.id} value={row.id}>{index + 1}. {row.description} · {row.unit} · {formatMoney(row.price)}</option>)}</select></label> : <label>Material *<div className="material-autocomplete"><div className="material-autocomplete-input">
                <input className="upper-input" value={materialForm.name} autoComplete="off" role="combobox" aria-expanded={materialSuggestionsOpen} aria-controls="offer-material-suggestions" onFocus={() => setMaterialSuggestionsOpen(true)} onBlur={(event) => { if (!event.currentTarget.closest('.material-autocomplete')?.contains(event.relatedTarget)) setMaterialSuggestionsOpen(false) }} onChange={(event) => { selectInventoryMaterial(event.target.value); setMaterialSuggestionsOpen(true) }} onKeyDown={(event) => { if (event.key === 'Escape') setMaterialSuggestionsOpen(false); if (event.key === 'ArrowDown' && matchingInventory.length) { event.preventDefault(); document.getElementById('offer-material-suggestions')?.querySelector('button')?.focus() } }} placeholder="Digite para buscar no estoque" required /><span>⌄</span>
              </div>{materialSuggestionsOpen && <div className="material-suggestions" id="offer-material-suggestions" role="listbox" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setMaterialSuggestionsOpen(false) }}>
                {matchingInventory.length > 0 ? matchingInventory.map((item) => <button type="button" role="option" aria-selected={materialForm.inventoryId === item.id} key={item.id} onMouseDown={(event) => event.preventDefault()} onClick={() => { selectInventoryMaterial(item.name, item); setMaterialSuggestionsOpen(false) }} onKeyDown={(event) => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); const buttons = [...event.currentTarget.parentElement.querySelectorAll('button')]; const next = buttons.indexOf(event.currentTarget) + (event.key === 'ArrowDown' ? 1 : -1); buttons[(next + buttons.length) % buttons.length]?.focus() } if (event.key === 'Escape') setMaterialSuggestionsOpen(false) }}><strong>{upper(item.name)}</strong><small>{formatQuantity(item.quantity, item.unit)} · {formatMoney(item.unitPrice)}/{materialUnit(item.unit)}</small></button>) : <div className="material-suggestion-empty"><strong>Novo material</strong><span>{upper(materialForm.name.trim()) || 'Material não cadastrado'}</span></div>}
              </div>}</div></label>}
              <label>Especificação<input className="upper-input" value={materialForm.detail} onChange={(event) => updateMaterial('detail', event.target.value)} placeholder="Ex.: Chapa 10 mm" /></label>
              <label>Unidade<select value={materialUnit(materialForm.unit)} disabled={materialForm.inventoryId != null || Boolean(sheet && materialForm.contractRow)} title={sheet && materialForm.contractRow ? 'A unidade vem da planilha do cliente' : materialForm.inventoryId != null ? 'A unidade vem do cadastro do estoque' : undefined} onChange={(event) => updateMaterial('unit', event.target.value)}>{materialUnits.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
              <label>{`Quantidade${perPiece ? ' por peça' : ''} (${materialUnit(materialForm.unit)}) *`}<input type="number" min={perPiece ? '0.0001' : quantityStep(materialForm.unit)} step={perPiece ? 'any' : quantityStep(materialForm.unit)} value={materialForm.quantity} onChange={(event) => updateMaterial('quantity', event.target.value)} placeholder={wholeUnit(materialForm.unit) && !perPiece ? '0' : '0,00'} required /></label>
              <label>{materialUnit(materialForm.unit) === 'kg' ? 'Valor unitário' : unitPriceLabel(materialForm.unit)}<input type="number" min="0" step="0.01" value={materialForm.unitPrice} onChange={(event) => updateMaterial('unitPrice', event.target.value)} placeholder="0,00" /></label>
              <div className="offer-inline-actions"><button className="offer-modal-cancel" type="button" onClick={closeMaterialForm}>Cancelar</button><button className="offer-add-resource-button" type="submit" disabled={saving}>{editingMaterialId != null ? 'Salvar alterações' : 'Adicionar material'}</button></div>
            </form>}
            {materials.length > 0 ? <><div className="offer-materials-head"><span>Material</span><span>Especificação</span><span>{perPiece ? 'Qtd. por peça' : 'Qtd. necessária'}</span><span>Estoque</span><span>Valor unitário</span><span>Valor total</span><span>Ações</span></div><div className="offer-materials-list">{checkedMaterials.map((material) => <div className={`offer-material-row offer-material-row--managed${material.id === editingMaterialId ? ' offer-material-row--editing' : ''}`} key={material.id}><div className="material-visual">{material.icon}</div><div className="material-name"><strong>{upper(material.name)}</strong><span>{upper(material.detail) || '—'}</span>{sheet && <small className="offer-material-sheet-row">{material.contractRow && sheetMaterial(material.contractRow) ? `Planilha · ${formatMoney(sheetMaterial(material.contractRow).price)}/${sheetMaterial(material.contractRow).unit}` : 'Fora da planilha: não entra no PDF'}</small>}</div><span className="offer-quantity-cell">{perPiece && material.quantityPerPiece != null ? <>{formatQuantity(material.quantityPerPiece, material.unit)}<small>{formatQuantity(material.quantity, material.unit)} no total</small></> : formatQuantity(material.quantity, material.unit)}</span><span className={`material-stock-status material-stock-status--${material.groupStockStatus}`}>{material.groupStockStatus === 'unknown' ? 'Não verificado' : material.groupPurchaseQuantity > 0 ? `Falta: ${formatQuantity(material.groupPurchaseQuantity, material.unit)}` : material.stockStatus === 'available' ? `Disponível: ${formatQuantity(material.stockAvailable, material.unit)}` : material.stockStatus === 'partial' ? `Parcial: ${formatQuantity(material.stockAvailable, material.unit)}` : material.stockStatus === 'unknown' ? 'Não verificado' : 'Sem estoque'}</span><span>{formatMoney(material.unitPrice)}</span><strong>{formatMoney(material.quantity * material.unitPrice)}</strong><div className="offer-resource-actions"><button className="offer-resource-edit" type="button" disabled={saving} onClick={() => editMaterial(material)} aria-label={`Editar ${material.name}`} title="Editar"><Pencil size={14} aria-hidden="true" /></button><button className="offer-resource-remove" type="button" disabled={saving} onClick={() => removeMaterial(material.id)} aria-label={`Remover ${material.name}`} title="Remover">×</button></div></div>)}</div></> : <button className="offer-empty-state" type="button" onClick={() => setMaterialFormOpen(true)}><Icon name="plus" /><strong>Nenhum material adicionado</strong><span>{sheet ? `Clique aqui ou no botão acima para escolher na lista de materiais da planilha ${contractTitles[sheet]}.` : 'Clique aqui ou no botão acima para buscar materiais cadastrados no estoque.'}</span></button>}
            <div className="offer-resource-subsection"><div className="offer-resource-heading"><div><span className="offer-details-section-title">Mão de obra</span><p>Vem das etapas do serviço: o tempo e a máquina ou o serviço de cada etapa, ao valor da hora do cadastro.</p></div></div>
              {laborEntries.length > 0 ? <><div className="offer-materials-head"><span>Tipo</span><span>Máquina / serviço</span><span>{perPiece ? 'Tempo por peça' : 'Tempo (h)'}</span><span>Setor</span><span>Valor/hora</span><span>Valor total</span><span>Ações</span></div><div className="offer-materials-list offer-labor-list">{laborEntries.map((entry) => <div className="offer-material-row offer-material-row--managed offer-material-row--labor" key={entry.id}><div className="material-visual"><Icon name={entry.type === 'machine' ? 'machines' : 'employees'} /></div><div className="material-name"><strong>{upper(entry.resource)}</strong><span>{entry.type === 'machine' ? 'Hora máquina' : 'Hora homem'} · {entry.stageCode ? stageLabel(entry.stageCode) : 'Lançada à mão antes das etapas'}</span></div><span className="offer-quantity-cell">{perPiece && stageTimesPerPiece[entry.stageCode] ? <>{Number(stageTimesPerPiece[entry.stageCode]).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} min<small>{minutesLabel(entry.hours * 60)} no total</small></> : `${Number(entry.hours).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} h`}</span><span>{upper(laborSector(entry))}</span><span>{formatMoney(entry.hourlyRate)}</span><strong>{formatMoney(entry.hours * entry.hourlyRate)}</strong><div className="offer-resource-actions">{!entry.stageCode && <button className="offer-resource-remove" type="button" disabled={saving} onClick={() => removeLabor(entry.id)} aria-label={`Remover ${entry.resource}`} title="Remover: a mão de obra agora vem das etapas">×</button>}</div></div>)}</div></> : <div className="offer-empty-state offer-empty-state--static"><strong>Nenhuma mão de obra ainda</strong><span>Informe o tempo e a máquina ou o serviço de cada etapa, em Etapas do serviço, e as horas aparecem aqui.</span></div>}
            </div>
            <div className="offer-resource-subsection offer-process-settings">
              {pieceHistory && emptyResources && <div className="piece-history-banner" role="status"><div><strong>Esta peça já foi feita antes.</strong><span>É possível preencher os materiais, as etapas e os tempos com base no histórico{pieceHistory.samples ? ` (média de ${pieceHistory.samples} ${pieceHistory.samples === 1 ? 'registro' : 'registros'})` : ` (última vez: ${pieceHistory.source || 'oferta anterior'})`}.</span></div><button type="button" className="offer-add-resource-button" disabled={saving} onClick={async () => { if (await saveResources(pieceHistory.resources)) setPieceHistory(null) }}>Preencher com o histórico</button></div>}
              <ServiceStageEditor layout={stageLayout} stages={stages} onToggle={toggleStage} onOrderChange={reorderStages} onRepeat={repeatStage} onRemove={removePassage} disabled={locked} stageTimes={perPiece ? stageTimesPerPiece : stageTimes} pieces={perPiece ? Number(offer.quantity) || 1 : null} onStageTime={changeStageTime} stageResources={stageResources} resourceOptions={{ machines, laborServices }} onStageResource={changeStageResource} sheet={sheet ? { title: contractTitles[sheet], rates: sheetRates } : null} />
              <fieldset className={choiceMissing(kind)}><legend>Tipo *</legend><div className="offer-kind-options"><label><input type="radio" name="offer-kind" checked={kind === 'service'} aria-invalid={Boolean(choiceMissing(kind)) || undefined} onChange={() => selectKind('service')} />Serviço</label><label><input type="radio" name="offer-kind" checked={kind === 'product'} aria-invalid={Boolean(choiceMissing(kind)) || undefined} onChange={() => selectKind('product')} />Produto</label></div></fieldset>
              <fieldset><legend>Fabricado a partir de</legend><div className="offer-kind-options">{[['sample', 'Amostra'], ['drawing', 'Desenho']].map(([key, label]) => <label key={key}><input type="radio" name="manufactured-from" checked={details.manufacturedFrom === key} onChange={() => updateDetails('manufacturedFrom', key)} />{label}</label>)}</div></fieldset>
              <fieldset><legend>Têmpera</legend><div className="offer-kind-options">{[[true, 'Sim'], [false, 'Não']].map(([key, label]) => <label key={label}><input type="radio" name="tempering" checked={details.tempering === key} onChange={() => updateDetails('tempering', key)} />{label}</label>)}</div></fieldset>
              <fieldset className={choiceMissing(details.urgency)}><legend>Tipo de proposta *</legend><div className="offer-kind-options">{[['normal', 'Normal'], ['emergency', 'Emergencial']].map(([key, label]) => <label key={key}><input type="radio" name="offer-urgency" checked={details.urgency === key} aria-invalid={Boolean(choiceMissing(details.urgency)) || undefined} onChange={() => updateDetails('urgency', key)} />{label}</label>)}</div></fieldset>
              <fieldset className={choiceMissing(details.serviceLocation)}><legend>Tipo de serviço *</legend><div className="offer-kind-options">{[['internal', 'Interno'], ['external', 'Externo']].map(([key, label]) => <label key={key}><input type="radio" name="offer-service-location" checked={details.serviceLocation === key} aria-invalid={Boolean(choiceMissing(details.serviceLocation)) || undefined} onChange={() => updateDetails('serviceLocation', key)} />{label}</label>)}</div></fieldset>
              {stages.includes('painting') && <label className="offer-service-field">Cor/Tipo<input className="upper-input" value={details.paintColor} maxLength={160} onChange={(event) => updateDetails('paintColor', event.target.value, false)} onBlur={() => saveResources()} /></label>}
              <label className="offer-service-field">Descrição da oferta{several && <small>Vale para todos os itens</small>}<textarea className="upper-input" aria-label="Descrição da oferta" value={details.description} maxLength={5000} rows={4} required onChange={(event) => updateDetails('description', event.target.value, false)} onBlur={() => saveResources()} /></label>
              <label className="offer-service-field">{several ? `Descrição do item ${offer.itemIndex + 1}` : 'Descrição do item'}<textarea className="upper-input" aria-label="Descrição do item" value={details.itemDescription} maxLength={5000} rows={2} placeholder="Opcional: só o que é deste item" onChange={(event) => updateDetails('itemDescription', event.target.value, false)} onBlur={() => saveResources()} /></label>
              <div className="offer-kind-options offer-strict-process"><label><input type="checkbox" checked={details.strictProcess} onChange={(event) => updateDetails('strictProcess', event.target.checked)} />Processo Injessado</label></div>
            </div>
            {sheet && sheetTable && <p className="offer-stage-hint offer-sheet-total" role="status">Pela planilha {contractTitles[sheet]} (hora normal): <strong>{formatMoney(sheetTotal)}</strong>. É o que o PDF cobra com as horas previstas{sheet === 'etiqueta' ? '; na etiqueta, o orçamento final usa as horas trabalhadas na OS' : ''}.</p>}
            <div className="offer-resource-totals">{[['Total de materiais', materialsTotal], ['Total de mão de obra', laborTotal], ['Total estimado', materialsTotal + laborTotal]].map(([label, value], index) => <div key={label} className={index === 2 ? 'offer-resource-total' : undefined}><span>{label}</span><strong>{formatMoney(value)}</strong>{perPiece && <small>{formatMoney(value / (Number(offer.quantity) || 1))} por peça · {offer.quantity} {Number(offer.quantity) === 1 ? 'peça' : 'peças'}</small>}</div>)}</div>
            </fieldset>
          </section>
        </div></div>
        <div className="offer-details-footer"><div className="offer-details-tip"><span>♡</span><p>{several ? 'Os anexos do item vão só para a OS dele; os da oferta, para a OS de todos os itens.' : 'Os anexos ficam vinculados à solicitação e à OS gerada.'}</p></div><div className="offer-details-actions"><label className="offer-attachment-button">📎 <strong>{several ? 'Anexo da oferta' : 'Anexo'}</strong><input className="visually-hidden-file" type="file" onChange={addAttachment} /></label>{rejectable(offer) && <button className="offer-discard-button" type="button" disabled={saving} onClick={() => setRejecting(true)}><X size={16} aria-hidden="true" />Recusar oferta</button>}{isCreating(offer) && <button className="offer-discard-button" type="button" disabled={saving} onClick={() => setDiscarding(true)}><Trash2 size={16} aria-hidden="true" />Descartar oferta</button>}{offer.orderCode ? <button className="offer-proposal-button" type="button" onClick={() => onSelectOrder(offer.orderCode)}>Ver OS {offer.orderCode}</button> : locked ? null : <button className="offer-proposal-button" type="button" onClick={goToProposal} disabled={saving}><Icon name="edit" /><strong>{saving ? 'Salvando...' : labelOffer ? 'Abrir OS da etiqueta' : 'Fazer proposta'}</strong></button>}</div></div>{openingLabel && <AcceptOfferModal offer={offer} onConfirm={async (body) => (await apiRequest(`/api/offers/${offer.id}/accept`, jsonOptions('POST', body))).item} onAccepted={async (item) => { await onRefresh(); onSelectOrder(item.code) }} onClose={() => setOpeningLabel(false)} />}{attachmentError && <p className="workflow-error" role="alert">{attachmentError}</p>}
      </main>
      {editingInfo && <OfferInfoEditModal offer={offer} itemId={itemId} onClose={() => setEditingInfo(false)} onSaved={async (result, { resized, described }) => { await onRefresh(); if (resized || described || result.contractCleared) setResourcesVersion((value) => value + 1); setEditingInfo(false); setInfoNotice([result.proposalDiscarded ? 'Informações atualizadas. A cotação anterior não vale mais e ficou guardada em “Ver cotações”: gere outra com os dados novos.' : result.quoteKept ? `Informações atualizadas só no sistema. ${result.quoteKept.number ? `A cotação nº ${result.quoteKept.number}` : 'A cotação'} continua valendo.` : 'Informações atualizadas.', result.contractCleared ? 'A planilha da oferta mudou: escolha novamente as etapas e os materiais.' : ''].filter(Boolean).join(' ')) }} />}
      {infoNotice && <p className="app-toast" role="status"><CircleCheck size={16} aria-hidden="true" />{infoNotice}</p>}
      {quoteDialog}
      {showingAnalysis && inAnalysis(fullOffer) && <OfferAnalysisModal offer={fullOffer} onSave={async (note) => { await saveOfferAnalysis(fullOffer, 'PUT', note); await onRefresh() }} onEnd={async () => { await saveOfferAnalysis(fullOffer, 'DELETE'); await onRefresh() }} onClose={() => setShowingAnalysis(false)} />}
      {discarding && <DiscardOfferModal offer={offer} onConfirm={discardOffer} onClose={() => setDiscarding(false)} />}
      {rejecting && <RejectOfferModal offer={offer} onConfirm={async (_, justification) => { await apiRequest(`/api/offers/${encodeURIComponent(offer.id)}/reject`, jsonOptions('POST', { justification })); await onRefresh().catch(() => {}); onNavigate('Ofertas e serviços') }} onClose={() => setRejecting(false)} />}
      {askingQuantity && <OfferQuantityModal offer={fullOffer} onConfirm={confirmQuantity} onClose={() => setAskingQuantity(false)} />}
    </div>
  )
}

// "Histórico da oferta" in the details and in Fazer proposta: opens Ver oferta (OfferOverview.jsx) and comes back here.
function OfferHistoryButton({ onClick }) {
  return <button className="offer-history-open" type="button" onClick={onClick}><History size={17} aria-hidden="true" />Histórico da oferta</button>
}

function ProposalBuilder({ collapsed, onToggle, activeNav, onNavigate, onLogout, tabs, onCloseTab, onReorderTabs, offer, onRefresh, onSelectOrder, onViewHistory }) {
  const cityOf = useClientCity()
  // Vários itens numa cotação (server/offerItems.js): the options sum the items; an accepted offer may have several OS.
  const several = Boolean(offer && isMultiItem(offer))
  const accepted = Boolean(offer && (several ? offerLocked(offer) : offer.orderCode))
  // The screen reopens as it was saved; a proposal generated after that save wins for its own option and the choice.
  const draft = offer?.proposalDraft
  const laterThanDraft = (current) => Boolean(current?.proposal) && (!current.proposalDraft || String(current.proposal.chosenAt || current.proposal.generatedAt || '') >= current.proposalDraft.savedAt)
  const generatedLater = laterThanDraft(offer)
  // "Gerar nova cotação com os dados do sistema": "keep" or "new" (the number), from here or from the details. Where the
  // materials, the hours or the quantity are no longer the ones of the quote, the options charge the costs of today.
  const changes = quoteChangesOf(offer)
  const [again, setAgain] = useState(() => offer?.proposal && changes.length ? quoteIntentOf(offer.id) : null)
  const [numberAsked, setNumberAsked] = useState(false)
  useEffect(clearQuoteIntent, [])
  const repriced = Boolean(again) && changesPrice(changes)
  const [selectedKey, setSelectedKey] = useState((generatedLater ? offer.proposal.key : draft?.selectedKey) || 'A')
  const [layoutOpen, setLayoutOpen] = useState(false)
  const [deadlineAsked, setDeadlineAsked] = useState(false)
  const [editingCell, setEditingCell] = useState(null)
  const [generated, setGenerated] = useState(Boolean(offer?.proposal))
  // A proposal already generated, or an e-mail already sent: confirmed first (2026-12-04).
  const [againAsked, setAgainAsked] = useState(false), [emailAgainAsked, setEmailAgainAsked] = useState(false)
  // "Enviar E-mail" is there from the start, but only works once the proposal PDF is generated.
  const [emailOpen, setEmailOpen] = useState(false)
  const [emailNotice, setEmailNotice] = useState('')
  useEffect(() => {
    if (!emailNotice) return
    const timer = setTimeout(() => setEmailNotice(''), 6000)
    return () => clearTimeout(timer)
  }, [emailNotice])
  async function proposalEmailSent({ email, registered = [], warnings = [] }) {
    setEmailOpen(false)
    setEmailNotice([`E-mail enviado para ${[...email.to, ...email.cc].join(', ')}`, ...registered.map((item) => `${item.email} cadastrado para o ${item.kind === 'client' ? 'cliente' : 'comprador'} ${item.name}`), ...warnings].join(' · '))
    try { await onRefresh() } catch { /* O erro de carregamento aparece na tela. */ }
  }
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // The message sits above the proposals, under the summary: it is brought into view, as the actions are further down.
  const errorRef = useRef(null)
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, [error])
  const resourceData = combinedResources(offer)
  const formatMoney = (value) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  // Materials, labor and hours come from the offer and cannot be edited here; only the delivery term, the gross profit
  // percentage and the discount are chosen in each option. The OS value is what the customer pays.
  const costs = proposalCosts(resourceData)
  const materialCost = costs.materials
  const defaultProposal = { deadline: offer?.deadline || '', margin: 0, discount: 0, kind: resourceData.kind ?? offer?.proposal?.kind ?? 'service', stages: resourceData.stages ?? offer?.proposal?.stages ?? [] }
  const optionCards = (current, withSystem = false) => [
    { ...defaultProposal, key: 'A', margin: 15, tone: 'green', icon: '♢', title: 'Opção A', tag: 'Personalizável', description: 'Defina os valores e o prazo desta opção.' },
    { ...defaultProposal, key: 'B', margin: 20, tone: 'blue', icon: '◎', title: 'Opção B', tag: 'Personalizável', description: 'Defina os valores e o prazo desta opção.' },
    { ...defaultProposal, key: 'C', margin: 25, tone: 'purple', icon: '✧', title: 'Opção C', tag: 'Personalizável', description: 'Defina os valores e o prazo desta opção.' },
    { ...defaultProposal, key: 'D', margin: 30, tone: 'red', icon: 'ϟ', title: 'Opção D', tag: 'Personalizável', description: 'Defina os valores e o prazo desta opção.' },
  ].map((proposal) => {
    const saved = current?.proposalDraft?.options?.find((option) => option.key === proposal.key), quote = current?.proposal
    // The discount in R$ (2026-12-22); an option saved before has only the %, turned into R$ on the value of the option.
    const restored = saved ? { ...proposal, margin: saved.margin, discount: saved.discount, ...(saved.discountValue != null ? { discountValue: saved.discountValue } : {}), deadline: saved.deadline } : proposal
    if (!laterThanDraft(current) || quote.key !== proposal.key) return restored
    const resources = combinedResources(current), quoted = { ...restored, ...quote, kind: resources.kind ?? quote.kind ?? 'service', stages: resources.stages ?? quote.stages ?? [] }
    // The % the quote was made with, not the one its value has over the costs of today.
    const discountValue = quote.option ? quote.option.discountValue : saved ? saved.discountValue : quote.discountValue
    return withSystem ? { ...quoted, margin: quote.option?.margin ?? (saved ? saved.margin : quote.margin), discount: quote.option?.discount ?? (saved ? saved.discount : quote.discount), discountValue } : quoted
  })
  const [proposals, setProposals] = useState(() => optionCards(offer, repriced))
  // Each option starts from the average of the proposals accepted with it; an option already saved in the offer keeps its
  // value and the others give way so the order A < B < C < D, with the minimum gap, holds. Saved options keep their values.
  const [marginStats, setMarginStats] = useState(null)
  const [declining, setDeclining] = useState(false)
  const [undoing, setUndoing] = useState(false)
  const [accepting, setAccepting] = useState(false)
  const [unaccepting, setUnaccepting] = useState(false), [choosingOrders, setChoosingOrders] = useState(false)
  const [draftSaving, setDraftSaving] = useState(false)
  // A proposal generated after the last save already differs from what was saved.
  const [unsaved, setUnsaved] = useState(Boolean(draft) && generatedLater)
  // Values changed here and not saved yet: "Histórico da oferta" leaves the screen, so it asks before losing them.
  const changedHere = useRef(false)
  const openHistory = () => { if (!changedHere.current || window.confirm('Você mudou valores desta proposta e ainda não salvou. Se abrir o histórico agora, essas mudanças se perdem. Abrir mesmo assim?')) onViewHistory() }
  useEffect(() => {
    let active = true
    apiRequest('/api/proposal-margins').then(({ items }) => {
      if (!active) return
      setMarginStats(items)
      if (draft) return
      setProposals((current) => {
        const fixed = current.findIndex((proposal) => proposal.key === offer?.proposal?.key)
        const margins = current.map((proposal, index) => index === fixed ? Number(proposal.margin) : items.find((item) => item.key === proposal.key)?.margin ?? Number(proposal.margin))
        for (let index = fixed + 1; index < margins.length; index++) if (index > 0) margins[index] = Math.max(margins[index], margins[index - 1] + PROPOSAL_MARGIN_GAP)
        for (let index = fixed - 1; index >= 0; index--) margins[index] = Math.max(0, Math.min(margins[index], margins[index + 1] - PROPOSAL_MARGIN_GAP))
        return current.map((proposal, index) => ({ ...proposal, margin: Math.round(margins[index] * 10) / 10 }))
      })
    }).catch(() => {})
    return () => { active = false }
  }, [offer?.id])
  // An offer created without the Prazo de execução gets it when the PDF is generated (or in Informações do serviço): the
  // options with no term take it, as they do when the offer is created with it.
  useEffect(() => {
    if (!offer?.deadline) return
    const empty = (proposal) => !String(proposal.deadline ?? '').trim()
    setProposals((current) => current.some(empty) ? current.map((proposal) => empty(proposal) ? { ...proposal, deadline: offer.deadline } : proposal) : current)
  }, [offer?.deadline])
  // The option of the generated PDF charges the PDF total, which a price list (Nestlé) or a price edited in the letter
  // sets by itself: the card shows that total and the gross profit over it, while its % and discount stay as saved.
  // Costs stay the GMAC ones. Changing the % or the discount goes back to the computed value, for a new PDF.
  const printed = offer?.proposal?.document && !repriced ? offer.proposal : null
  // The discount is typed in R$ (2026-12-22): while it is typed the card keeps the text; an option from before has only the %.
  const typedDiscount = (proposal) => proposal.discountValue == null || proposal.discountValue === '' ? null : typeof proposal.discountValue === 'string' ? Number(parseMoney(proposal.discountValue) || 0) : Number(proposal.discountValue)
  const pricingOf = (proposal) => proposalPricing({ materials: costs.materials, labor: costs.labor, margin: proposal.margin, discount: proposal.discount, discountValue: typedDiscount(proposal) })
  const asPrinted = (proposal) => printed && proposal.key === printed.key && Number(proposal.margin) === Number(printed.margin) && Math.abs(pricingOf(proposal).discountValue - pricingOf(printed).discountValue) < 0.005
  const visibleProposals = proposals.map((proposal) => {
    const pricing = pricingOf(proposal)
    const charged = asPrinted(proposal) ? { osValue: osValueOf(printed), profit: Math.round((osValueOf(printed) - pricing.serviceValue) * 100) / 100 } : {}
    return { ...proposal, materials: costs.materials, labor: costs.labor, machine: hoursText(costs.machineHours), serviceTime: hoursText(costs.serviceHours), totalTime: hoursText(costs.totalHours), ...pricing, ...charged }
  })
  const selectedProposal = visibleProposals.find((proposal) => proposal.key === selectedKey) || visibleProposals[0]
  function updateProposal(key, field, value) {
    setGenerated(false)
    setUnsaved(true)
    changedHere.current = true
    setProposals((current) => current.map((proposal) => proposal.key === key ? { ...proposal, [field]: value } : proposal))
  }

  // Opening (or leaving with Esc) the discount only shows its value in the box: nothing changed yet.
  const typeDiscount = (key, value) => setProposals((current) => current.map((proposal) => proposal.key === key ? { ...proposal, discountValue: value } : proposal))
  function saveEditedValue(key, field, value) {
    // The discount in R$: less than the value of the option before it; a text that is not a value goes back to what it was.
    if (field === 'discountValue') {
      const parsed = parseMoney(String(value ?? '').trim()), option = visibleProposals.find((proposal) => proposal.key === key)
      const amount = parsed === null ? null : Number(parsed || 0)
      // Unchanged: the option stays as it was (an option from before keeps its %).
      if (amount !== null && Math.abs(amount - Number(editingCell?.initial ?? 0)) < 0.005) { typeDiscount(key, editingCell?.raw); setEditingCell(null); return }
      if (amount === null || amount >= option.grossValue && amount > 0) {
        typeDiscount(key, editingCell?.raw)
        setEditingCell(null)
        setError(amount === null ? 'Informe o desconto em reais, como 200,00.' : `O desconto da opção ${key} precisa ser menor que o valor dela antes do desconto (${formatMoney(option.grossValue)}).`)
        return
      }
      setError('')
      updateProposal(key, field, Math.round(amount * 100) / 100)
      setEditingCell(null)
      return
    }
    const limits = { margin: 1000, discount: 100 }
    const nextValue = field in limits ? Math.min(limits[field], Math.max(0, Number(String(value).replace(',', '.')) || 0)) : value
    if (field === 'margin') {
      // The options never cross: each stays at least PROPOSAL_MARGIN_GAP points away from its neighbours.
      const index = proposals.findIndex((proposal) => proposal.key === key)
      const { min, max } = marginLimits(proposals.map((proposal) => proposal.margin), index)
      if (nextValue < min || nextValue > max) {
        updateProposal(key, field, editingCell?.initial ?? proposals[index].margin)
        setEditingCell(null)
        const previous = proposals[index - 1], next = proposals[index + 1]
        setError(`A opção ${key} precisa ficar ${[previous && `pelo menos ${PROPOSAL_MARGIN_GAP} pontos acima da ${previous.key} (${String(previous.margin).replace('.', ',')}%)`, next && `pelo menos ${PROPOSAL_MARGIN_GAP} pontos abaixo da ${next.key} (${String(next.margin).replace('.', ',')}%)`].filter(Boolean).join(' e ')}: use de ${String(min).replace('.', ',')}% a ${String(max).replace('.', ',')}%.`)
        return
      }
      setError('')
    }
    updateProposal(key, field, nextValue)
    setEditingCell(null)
  }

  function renderEditable(proposal, field, displayValue, inputType = 'text') {
    const isEditing = editingCell?.key === proposal.key && editingCell.field === field
    // Prazo de execução (server/executionTerm.js): the days of this option; left empty, it goes back to what it was.
    if (isEditing && field === 'deadline' && termDays(offer.deadline) !== null) {
      const days = (value) => termOf(value.replace(/\D/g, '').slice(0, 3)), keep = (value) => saveEditedValue(proposal.key, field, days(value) || editingCell.initial || offer.deadline)
      return <input className="proposal-inline-edit" type="number" inputMode="numeric" min="1" max="999" step="1" aria-label={`Prazo de entrega da opção ${proposal.key}, em dias`} value={termDays(proposal.deadline) ?? ''} autoFocus onClick={(event) => event.stopPropagation()} onChange={(event) => updateProposal(proposal.key, field, days(event.target.value))} onBlur={(event) => keep(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') keep(event.currentTarget.value); if (event.key === 'Escape') saveEditedValue(proposal.key, field, editingCell.initial) }} />
    }
    // The discount keeps what is being typed ("200,"), not the value worked out from it.
    if (isEditing && field === 'discountValue') {
      const typed = proposals.find((item) => item.key === proposal.key)?.discountValue, shown = typeof typed === 'number' ? String(typed).replace('.', ',') : typed ?? ''
      return <span className="proposal-inline-money"><span aria-hidden="true">R$</span><input className="proposal-inline-edit" type="text" inputMode="decimal" aria-label={`Desconto da opção ${proposal.key}, em reais`} value={shown} autoFocus onClick={(event) => event.stopPropagation()} onChange={(event) => updateProposal(proposal.key, field, event.target.value)} onBlur={(event) => saveEditedValue(proposal.key, field, event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') saveEditedValue(proposal.key, field, event.currentTarget.value); if (event.key === 'Escape') { typeDiscount(proposal.key, editingCell.raw); setEditingCell(null) } }} /></span>
    }
    if (isEditing) return <input className="proposal-inline-edit" type={inputType} value={proposal[field]} autoFocus onClick={(event) => event.stopPropagation()} onChange={(event) => updateProposal(proposal.key, field, event.target.value)} onBlur={(event) => saveEditedValue(proposal.key, field, event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') saveEditedValue(proposal.key, field, event.currentTarget.value); if (event.key === 'Escape') setEditingCell(null) }} />
    return <><strong>{displayValue}</strong><button className="proposal-edit-button" type="button" onClick={(event) => { event.stopPropagation(); const raw = proposals.find((item) => item.key === proposal.key)?.[field]; if (field === 'discountValue') typeDiscount(proposal.key, proposal.discountValue); setEditingCell({ key: proposal.key, field, initial: proposal[field], raw }) }} aria-label={`Editar ${field}`}><Icon name="edit" /></button></>
  }

  // Keeps the four options and the chosen one, so the quote can be finished later or by someone else.
  async function saveDraft() {
    setDraftSaving(true); setError('')
    try {
      await apiRequest(`/api/offers/${encodeURIComponent(offer.id)}/proposal-draft`, jsonOptions('PUT', { selectedKey, options: visibleProposals.map(({ key, margin, discount, discountValue, deadline }) => ({ key, margin: Number(margin), discount: Number(discount), discountValue: Number(discountValue) || 0, deadline: String(deadline ?? '') })) }))
      setUnsaved(false)
      changedHere.current = false
      await onRefresh().catch(() => {})
    } catch (caught) { setError(caught.message) }
    finally { setDraftSaving(false) }
  }

  // Another quote was chosen, or the system took the data of the quote: the options are the ones of the quote again.
  async function quoteChanged(item) {
    await onRefresh()
    setAgain(null)
    setProposals(optionCards(item))
    if (item.proposal) setSelectedKey(item.proposal.key)
    setGenerated(Boolean(item.proposal))
    changedHere.current = false
  }
  function makeAgain(number) {
    setAgain(number)
    if (changesPrice(changes)) {
      setProposals(optionCards(offer, true))
      setSelectedKey(offer.proposal.key)
    }
    setGenerated(false)
  }

  // The commercial models (A, B, Nestlé and Etiqueta) are chosen and filled in the next window.
  function openModels(confirmed = false) {
    if (!offer) return
    if (!selectedProposal.stages.length) {
      setError('Defina as etapas nos detalhes da oferta antes de gerar a proposta.')
      return
    }
    // With several items, each one with its stages planned.
    const problem = several ? offerItemList(offer).map((item, index) => { const itemStages = item.resources?.stages || []; const found = itemStages.length ? stagePlanProblem(itemStages, item.resources) : 'Defina as etapas nos detalhes da oferta antes de gerar a proposta.'; return found && `Item ${index + 1} (${upper(item.service)}): ${found}` }).find(Boolean) : stagePlanProblem(selectedProposal.stages, offer.resources)
    if (problem) {
      setError(several ? `${problem}${problem.endsWith('proposta.') ? '' : ` ${stagePlanPlace}`}` : `${problem} ${stagePlanPlace}`)
      return
    }
    const choice = offerItemList(offer).map((item, index) => { const found = serviceChoicesProblem(item.resources); return found && several ? `Item ${index + 1} (${upper(item.service)}): ${found}` : found }).find(Boolean)
    if (choice) {
      setError(`${choice} ${serviceChoicesPlace}`)
      return
    }
    setError('')
    if (offer.proposal && !confirmed && !again) {
      if (changes.length) setNumberAsked(true)
      else setAgainAsked(true)
      return
    }
    // Without the Prazo de execução the PDF is not generated: it is asked first, then the models open as usual.
    if (!offer.deadline) {
      setDeadlineAsked(true)
      return
    }
    setLayoutOpen(true)
  }

  async function saveExecutionTerm(deadline) {
    await apiRequest(`/api/offers/${encodeURIComponent(offer.id)}/deadline`, jsonOptions('PUT', { deadline }))
    await onRefresh().catch(() => {})
    setDeadlineAsked(false)
    setLayoutOpen(true)
  }

  async function proposalSaved(item) {
    await onRefresh()
    // The option takes what was saved with the PDF: a price list states its own total, so its % is the real one.
    const saved = item?.proposal
    if (saved) setProposals((current) => current.map((proposal) => proposal.key === saved.key ? { ...proposal, margin: saved.margin, discount: saved.discount, discountValue: saved.discountValue ?? undefined, deadline: saved.deadline } : proposal))
    setGenerated(true)
    setAgain(null)
    setLayoutOpen(false)
    // The PDF needs the session, so it is fetched and saved instead of opened by a plain link.
    downloadFile(`/api/offers/${offer.id}/proposal.pdf`, `proposta-${offer.code}.pdf`).catch((caught) => setError(caught.message))
  }

  // Confirmed in AcceptOfferModal; the error stays in the modal.
  const acceptOffer = (body) => apiRequest(`/api/offers/${offer.id}/accept`, jsonOptions('POST', body))
  async function offerAccepted(item) {
    await onRefresh()
    onSelectOrder(item.code)
  }

  if (!offer) return <div className="dashboard-shell proposal-shell"><Sidebar collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} /><main className="proposal-main"><WorkspaceTabs tabs={tabs} activeNav={activeNav} onNavigate={onNavigate} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} /><p>Selecione uma oferta para fazer a proposta.</p><button type="button" onClick={() => onNavigate('Ofertas e serviços')}>Voltar às ofertas</button></main></div>

  return (
    <div className="dashboard-shell proposal-shell">
      <Sidebar collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} />
      <main className="proposal-main">
        <WorkspaceTabs tabs={tabs} activeNav={activeNav} onNavigate={onNavigate} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} />
        <div className="proposal-header"><div><button className="proposal-back-button" type="button" onClick={() => onNavigate('Detalhes da oferta')} aria-label="Voltar para detalhes"><ArrowLeft size={24} aria-hidden="true" /></button><div><h1>Fazer proposta</h1><p>Escolha uma das quatro opções e ajuste os valores para esta solicitação.</p></div></div><OfferHistoryButton onClick={openHistory} /></div>
        <QuoteStatusNote offer={offer} onChanged={quoteChanged} onAgain={makeAgain} again={again} />
        {again && <QuoteAgainNote offer={offer} number={again} onStop={() => { setAgain(null); setProposals(optionCards(offer)); setGenerated(true) }} />}
        <section className="proposal-service-summary"><div className="proposal-service-image">▰</div><div className="proposal-service-client"><h2>{upper(workTitle(offer))}{hasOwnTitle(offer) ? <span className="proposal-more-items">{titleItemsText(offer)}</span> : several && <span className="proposal-more-items">{moreItemsText(offer)}: {offerItemList(offer).slice(1).map((item) => upper(item.service)).join(', ')}</span>}</h2><span>Cliente solicitante</span><strong>{offer.company}</strong>{cityOf(offer.cnpj) && <small>{upper(cityOf(offer.cnpj))}</small>}<small>{documentKind(offer.cnpj)}: {offer.cnpj}</small>{offer.requester && <small>{requestersLabel(offerRequesterNames(offer).length)}: {offer.requester}</small>}<small>Etiqueta: {offer.labelNumber || 'não informada'}</small></div><div className="proposal-service-fact"><span>▣</span><div><small>{isDay(offer.deadline) ? 'Prazo solicitado' : 'Prazo de execução'}</small><strong>{termText(offer.deadline) || 'Não informado'}</strong></div><span>◇</span><div><small>Quantidade</small><strong>{several ? <ItemsQuantity offer={offer} /> : quantityText(offer)}</strong></div></div><div className="proposal-service-summary-copy"><strong>Resumo do serviço</strong><p>{upper(offer.description)}</p><ItemDescriptions offer={offer} /></div><div className="proposal-material-summary"><span>Materiais informados</span><strong>{formatMoney(materialCost)}</strong><button type="button" onClick={() => onNavigate('Detalhes da oferta')}>Ver detalhamento <span>›</span></button></div></section>
        {several && <ItemValuesTable offer={offer} option={selectedProposal} printedShares={asPrinted(selectedProposal) ? offer.proposal.items : null} />}
        {error && <p ref={errorRef} className="workflow-error" role="alert">{error}</p>}
        <h2 className="proposal-section-heading">Escolha uma das propostas abaixo ou personalize os valores</h2>
        <div className="proposal-card-grid">{visibleProposals.map((proposal) => <article className={`proposal-card proposal-card--${proposal.tone} ${selectedKey === proposal.key ? 'proposal-card--selected' : ''}`} key={proposal.key} onClick={() => { setSelectedKey(proposal.key); if (proposal.key !== selectedKey) { setGenerated(false); setUnsaved(true) } }}><div className="proposal-card-heading"><div><span className="proposal-card-label">PROPOSTA {proposal.key}</span><div className="proposal-card-intro"><span className="proposal-card-icon">{proposal.icon}</span><div><strong>{proposal.title}</strong><p>{proposal.description}</p></div></div></div><span className="proposal-card-tag">{proposal.tag}</span></div><div className="proposal-card-content"><div className="proposal-card-column"><div><span>◇</span><label>Materiais</label><strong>{formatMoney(proposal.materials)}</strong></div><div><span>♧</span><label>Mão de obra</label><strong>{formatMoney(proposal.labor)}</strong></div><div><span>＄</span><label>Valor do serviço</label><strong>{formatMoney(proposal.serviceValue)}</strong></div><div><span>▥</span><label>% de lucro bruto</label>{renderEditable(proposal, 'margin', `${Number(proposal.margin).toFixed(1).replace('.', ',')}%`, 'number')}</div>{marginStats && (() => { const stat = marginStats.find((item) => item.key === proposal.key); return stat && <small className="proposal-margin-hint">{stat.accepted ? `Média de ${stat.accepted} ${stat.accepted === 1 ? 'proposta aceita' : 'propostas aceitas'}` : 'Ainda sem propostas aceitas'}{stat.rate != null ? ` · ${stat.rate}% de aceite (${stat.won} de ${stat.won + stat.declined})` : ''}</small> })()}<div><span>◇</span><label>Desconto</label>{renderEditable(proposal, 'discountValue', amountWithPercent(proposal.discountValue, proposal.discount))}</div></div><div className="proposal-card-column"><div><span>◷</span><label>Prazo de entrega</label>{renderEditable(proposal, 'deadline', termText(proposal.deadline))}</div><div><span>⚙</span><label>Tempo de máquina</label><strong>{proposal.machine}</strong></div><div><span>◷</span><label>Tempo de serviço</label><strong>{proposal.serviceTime}</strong></div><div><span>◔</span><label>Horas totais</label><strong>{proposal.totalTime}</strong></div></div></div><div className="proposal-price"><strong>Valor da OS<small>valor cobrado do cliente</small></strong><b>{formatMoney(proposal.osValue)}</b></div><div className="proposal-profit"><strong>Lucro bruto esperado</strong><b>{formatMoney(proposal.profit)}</b></div></article>)}</div>
        <div className="proposal-bottom"><div className="proposal-notice"><span>ⓘ</span><div><strong>Confira os valores</strong><p>Materiais, mão de obra e horas vêm dos detalhes da oferta. Ajuste o prazo, o % de lucro bruto e o desconto: o Valor da OS é o que será cobrado do cliente no PDF.</p></div></div><div className="proposal-actions"><button className="proposal-cancel-button" type="button" onClick={() => onNavigate('Detalhes da oferta')}>× <strong>Cancelar</strong></button><button className="proposal-cancel-button" type="button" disabled={draftSaving || accepted || offer.status === 'rejected'} onClick={saveDraft}><Save size={17} aria-hidden="true" /><strong>{draftSaving ? 'Salvando...' : 'Salvar'}</strong></button><button className="proposal-send-button" type="button" onClick={() => openModels()}><Icon name="send" /><strong>Gerar proposta em PDF</strong></button><button className="proposal-cancel-button proposal-email-button" type="button" disabled={!generated || !offer.proposal} title={generated && offer.proposal ? 'Enviar a proposta por e-mail' : 'Gere a proposta em PDF para enviar por e-mail'} onClick={() => offer.proposalEmails?.length ? setEmailAgainAsked(true) : setEmailOpen(true)}><Mail size={17} aria-hidden="true" /><strong>Enviar E-mail</strong></button></div></div>
        {(offer.proposalDraft || unsaved) && <p className={`proposal-draft-status${unsaved ? ' proposal-draft-status--unsaved' : ''}`} role="status">{unsaved ? 'Alterações ainda não salvas.' : <CircleCheck size={16} aria-hidden="true" />}{offer.proposalDraft && ` ${unsaved ? 'Última vez: proposta' : 'Proposta'} ${offer.proposalDraft.selectedKey} salva por ${offer.proposalDraft.savedByName} em ${new Date(offer.proposalDraft.savedAt).toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })}.`}</p>}
        {generated && <div className="proposal-generated-actions"><DownloadLink url={`/api/offers/${offer.id}/proposal.pdf`} name={`proposta-${offer.code}.pdf`}>Baixar PDF da proposta{offer.proposal?.document ? ` · ${modelLabel(offer.proposal.document)}` : ''}</DownloadLink><button className="proposal-cancel-button" type="button" onClick={() => onNavigate('Ofertas e serviços')}>Retornar às ofertas</button>{!accepted && offer.status !== 'rejected' && <button className="proposal-cancel-button proposal-decline-button" type="button" disabled={saving} onClick={() => setDeclining(true)}>Cliente recusou a proposta</button>}{offer.status === 'rejected' ? <><span className="proposal-declined-note">Proposta {offer.proposalDecline?.key || offer.proposal?.key} recusada pelo cliente{offer.proposalDecline?.reason ? ` · ${offer.proposalDecline.reason}` : ''}</span>{offer.proposalDecline && <button className="proposal-cancel-button" type="button" onClick={() => setUndoing(true)}>Desfazer recusa</button>}</> : <button className="proposal-send-button" type="button" disabled={saving || accepted} onClick={() => setAccepting(true)}>{accepted ? several ? `${itemOrderCodes(offer).length} OS ${itemOrderCodes(offer).length === 1 ? 'gerada' : 'geradas'}` : `OS ${offer.orderCode} gerada` : 'Aceitar Oferta'}</button>}{accepted && <><button className="proposal-cancel-button" type="button" onClick={() => several && itemOrderCodes(offer).length > 1 ? setChoosingOrders(true) : onSelectOrder(several ? itemOrderCodes(offer)[0] : offer.orderCode)}>Ver OS</button><button className="proposal-cancel-button proposal-decline-button" type="button" onClick={() => setUnaccepting(true)}>Desfazer aceite</button></>}</div>}
      </main>
      {accepting && <AcceptOfferModal offer={offer} onConfirm={acceptOffer} onAccepted={offerAccepted} onClose={() => setAccepting(false)} />}
      {unaccepting && <UndoAcceptModal offer={offer} orderCode={offer.orderCode} several={several} onConfirm={async (codes) => { await apiRequest(`/api/offers/${encodeURIComponent(offer.id)}/unaccept`, jsonOptions('POST', codes ? { orderCodes: codes } : {})); await onRefresh(); setGenerated(true) }} onClose={() => setUnaccepting(false)} />}
      {choosingOrders && <OfferOrdersModal offer={offer} onSelect={(code) => { setChoosingOrders(false); onSelectOrder(code) }} onClose={() => setChoosingOrders(false)} />}
      {undoing && <UndoDeclineModal offer={offer} onConfirm={async () => { await apiRequest(`/api/offers/${encodeURIComponent(offer.id)}/undecline`, jsonOptions('POST', {})); await onRefresh() }} onClose={() => setUndoing(false)} />}
      {declining && <DeclineProposalModal offer={offer} onConfirm={async (decline) => { await apiRequest(`/api/offers/${encodeURIComponent(offer.id)}/decline`, jsonOptions('POST', decline)); await onRefresh() }} onClose={() => setDeclining(false)} />}
      {deadlineAsked && <ExecutionTermModal offer={offer} onConfirm={saveExecutionTerm} onClose={() => setDeadlineAsked(false)} />}
      {/* Reached by another way (a tab, the list) with the quantity still "A definir": asked here too; cancelling goes back. */}
      {hasPendingQuantity(offer) && <OfferQuantityModal offer={offer} onConfirm={async (body) => { await apiRequest(`/api/offers/${encodeURIComponent(offer.id)}/quantity`, jsonOptions('PUT', body)); await onRefresh() }} onClose={() => onNavigate('Detalhes da oferta')} />}
      {layoutOpen && <ProposalDocumentModal offer={offer} option={selectedProposal} initialModel={contractOf(offer) === 'nestle' ? 'nestle' : several ? 'model-b' : null} number={again} onClose={() => setLayoutOpen(false)} onSaved={proposalSaved} />}
      {numberAsked && <QuoteNumberModal quote={currentQuote(offer)} changes={changes} onClose={() => setNumberAsked(false)} onConfirm={(number) => { setNumberAsked(false); makeAgain(number); openModels(true) }} />}
      {emailOpen && <ProposalEmailModal offer={offer} onClose={() => setEmailOpen(false)} onSent={proposalEmailSent} />}
      {againAsked && <ProposalAgainConfirm proposal={offer.proposal} emails={offer.proposalEmails || []} onCancel={() => setAgainAsked(false)} onConfirm={() => { setAgainAsked(false); openModels(true) }} />}
      {emailAgainAsked && <EmailAgainConfirm emails={offer.proposalEmails || []} onCancel={() => setEmailAgainAsked(false)} onConfirm={() => { setEmailAgainAsked(false); setEmailOpen(true) }} />}
      {emailNotice && <p className="app-toast" role="status"><CircleCheck size={16} aria-hidden="true" />{emailNotice}</p>}
    </div>
  )
}

const loadMaterialRequestHistory = (id, signal) => apiRequest(`/api/material-requests/${encodeURIComponent(id)}/history`, { signal })

function OrdersScreen({ collapsed, onToggle, activeNav, onNavigate, onLogout, tabs, onCloseTab, onReorderTabs, offers, orders, onSelectOffer, onSelectOrder, onRefresh, materialRequestTarget, onRequestLocated }) {
  const [manualRequests, setManualRequests] = useState([])
  const [requestCodes, setRequestCodes] = useState({})
  const [requestListError, setRequestListError] = useState('')
  const [manualInventory, setManualInventory] = useState(null)
  const [openingRequest, setOpeningRequest] = useState(false)
  const [historyRequest, setHistoryRequest] = useState(null)
  const requests = useMemo(() => [...manualRequests.map((item) => ({ ...item, quantity: item.purchaseQuantity, requiredQuantity: Number(item.quantity), receipt: item.requestReceipt, rejection: item.requestRejection })), ...purchaseMaterialRequests(offers, orders).map((item) => ({ ...item, code: requestCodes[item.id] || null }))], [offers, orders, manualRequests, requestCodes])
  async function refreshMaterialRequests() {
    try { const data = await apiRequest('/api/material-requests'); setManualRequests(data.manualRequests || []); setRequestCodes(data.codes || {}); setRequestListError('') }
    catch (error) { setRequestListError(error.message); throw error }
  }
  useEffect(() => {
    const controller = new AbortController()
    const refresh = async () => {
      try { const data = await apiRequest('/api/material-requests', { signal: controller.signal }); if (!controller.signal.aborted) { setManualRequests(data.manualRequests || []); setRequestCodes(data.codes || {}); setRequestListError('') } }
      catch (error) { if (!controller.signal.aborted) setRequestListError(error.message) }
    }
    refresh()
    const stopPolling = pollWhileVisible(refresh, 10000)
    return () => { controller.abort(); stopPolling() }
  }, [])
  async function openManualRequest() {
    if (openingRequest) return
    setOpeningRequest(true)
    setRequestListError('')
    try { setManualInventory((await loadOverviewInventory()).items) }
    catch (error) { setRequestListError(error.message) }
    finally { setOpeningRequest(false) }
  }
  async function saveManualRequest(body) {
    const data = await apiRequest('/api/material-requests', jsonOptions('POST', body))
    setManualRequests((current) => [data.item, ...current])
  }
  const requestRows = useRef(new Map())
  const [highlightedRequests, setHighlightedRequests] = useState([])
  useLayoutEffect(() => {
    if (!materialRequestTarget) return undefined
    const matches = requests.filter((request) => request.orderCode === materialRequestTarget.orderCode)
    const frame = window.requestAnimationFrame(() => {
      const firstRow = requestRows.current.get(matches[0]?.id)
      if (firstRow) {
        firstRow.scrollIntoView({ block: 'center', behavior: 'instant' })
        firstRow.querySelector('button')?.focus({ preventScroll: true })
        setHighlightedRequests(matches.map((request) => request.id))
      }
      onRequestLocated(null)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [materialRequestTarget, requests, onRequestLocated])
  useEffect(() => {
    if (!highlightedRequests.length) return undefined
    const timer = window.setTimeout(() => setHighlightedRequests([]), 2400)
    return () => window.clearTimeout(timer)
  }, [highlightedRequests])
  const [materialEntry, setMaterialEntry] = useState(null)
  const [materialEntryError, setMaterialEntryError] = useState('')
  const [openingMaterialId, setOpeningMaterialId] = useState(null)
  const [rejectingRequest, setRejectingRequest] = useState(null)
  const [entryToast, setEntryToast] = useState('')
  useEffect(() => { if (!entryToast) return undefined; const timer = window.setTimeout(() => setEntryToast(''), 5000); return () => window.clearTimeout(timer) }, [entryToast])

  async function openMaterialEntry(request) {
    if (openingMaterialId) return
    setOpeningMaterialId(request.id)
    setMaterialEntryError('')
    try {
      const inventory = await loadOverviewInventory()
      const existing = findInventoryMaterial(request, inventory.items), unitPrice = Number(request.unitPrice ?? existing?.unitPrice) || 0
      // The window "Dar entrada" opens with the material of the request; other materials of the same note can be added to it.
      setMaterialEntry({ materialId: existing?.id ?? null, name: existing?.name || request.name || '', unit: materialUnit(existing?.unit ?? request.unit), quantity: request.quantity, unitPrice: unitPrice ? unitPrice.toFixed(2) : '', materialRequestId: request.id, receiptId: newId(), orderCode: request.orderCode || '' })
    } catch (error) { setMaterialEntryError(error.message) }
    finally { setOpeningMaterialId(null) }
  }

  async function materialEntered(entry) {
    setMaterialEntry(null)
    setEntryToast(entryNotice(entry))
    try { await onRefresh(); await refreshMaterialRequests() } catch (error) { setMaterialEntryError(error.message) }
  }

  async function rejectMaterialRequest(request) {
    await apiRequest(`/api/material-requests/${encodeURIComponent(request.id)}/reject`, { method: 'POST' })
    try { await onRefresh(); await refreshMaterialRequests() } catch (error) { setMaterialEntryError(error.message) }
  }

  return <div className="dashboard-shell orders-shell">
    <Sidebar collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} />
    <main className="orders-main"><WorkspaceTabs tabs={tabs} activeNav={activeNav} onNavigate={onNavigate} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} />
      <div className="orders-header"><h1>Pedidos de material</h1><button className="os-button os-button--primary material-request-create" type="button" disabled={openingRequest} onClick={openManualRequest}><Icon name="plus" />{openingRequest ? 'Carregando...' : 'Solicitar material'}</button></div>
<div className="material-orders-table"><SortableRows rows={requests} columns={[{ key: "Código", label: "Código", value: (request) => request.code }, { key: "Material solicitado", label: "Material solicitado", value: (request) => request.name }, { key: "Especificação", label: "Especificação", value: (request) => request.detail }, { key: "Quantidade a pedir", label: "Quantidade a pedir", value: (request) => Number(request.quantity), numeric: true }, { key: "Quantidade necessária", label: "Quantidade necessária", value: (request) => Number(request.requiredQuantity), numeric: true }, { key: "OS / Oferta relacionada", label: "OS / Oferta relacionada", value: (request) => request.orderCode || request.offerCode }, { key: "Data", label: "Data", value: (request) => request.requestedAt, numeric: true }, { key: "Ações", label: "Ações" }, { key: "Histórico", label: "Histórico" }]}>{(sorted) => <table><thead><tr><SortHeader column={sorted.columns[0]} list={sorted} className="material-orders-code" /><SortHeader column={sorted.columns[1]} list={sorted} /><SortHeader column={sorted.columns[2]} list={sorted} /><SortHeader column={sorted.columns[3]} list={sorted} className="material-orders-quantity" /><SortHeader column={sorted.columns[4]} list={sorted} className="material-orders-quantity" /><SortHeader column={sorted.columns[5]} list={sorted} className="material-orders-order" /><SortHeader column={sorted.columns[6]} list={sorted} className="material-orders-date" /><th className="material-orders-actions">Ações</th><th className="material-orders-history">Histórico</th></tr></thead><tbody>{sorted.rows.map((request) => <tr key={request.id} ref={(node) => { if (node) requestRows.current.set(request.id, node); else requestRows.current.delete(request.id) }} className={highlightedRequests.includes(request.id) ? 'material-request--highlighted' : undefined}><td data-label="Código" className="material-orders-code"><strong>{request.code || '—'}</strong></td><td data-label="Material solicitado"><button className="material-order-link" type="button" onClick={() => onNavigate('Estoque')}><strong>{request.name}</strong></button></td><td data-label="Especificação">{request.detail || '—'}</td><td data-label="Quantidade a pedir"><strong>{formatQuantity(request.quantity, request.unit)}</strong></td><td data-label="Quantidade necessária">{formatQuantity(request.requiredQuantity, request.unit)}</td><td data-label="OS / Oferta relacionada">{request.manual ? <span>Sem OS vinculada<small>Pedido manual</small></span> : <><button className="material-order-link" type="button" onClick={() => request.orderCode ? onSelectOrder(request.orderCode) : onSelectOffer(request.offerId)}>{request.orderCode || request.offerCode}<Icon name="eye" /></button>{!request.orderCode && <small>Aguardando OS</small>}</>}</td><td data-label="Data">{displayDate(request.requestedAt)}</td><td data-label="Ações" className="material-orders-actions">{request.rejection ? <span className="material-order-refused" role="status"><CircleX size={16} aria-hidden="true" />Pedido recusado</span> : request.receipt && request.quantity <= 0 ? <span className="material-order-received" role="status"><CircleCheck size={16} aria-hidden="true" />Material solicitado adicionado</span> : <div className="material-orders-action-group"><button className="material-order-action material-order-action--add" type="button" disabled={Boolean(openingMaterialId)} onClick={() => openMaterialEntry(request)}><Icon name="plus" />{openingMaterialId === request.id ? 'Carregando...' : 'Adicionar material'}</button><button className="material-order-action material-order-action--reject" type="button" disabled={Boolean(openingMaterialId)} onClick={() => setRejectingRequest(request)}><X size={15} aria-hidden="true" />Recusar pedido</button></div>}</td><td data-label="Histórico" className="material-orders-history"><button className="os-icon-button material-request-history-button" type="button" title="Histórico do pedido" aria-label={`Ver histórico do pedido de ${request.name}`} onClick={() => setHistoryRequest(request)}><Info size={17} aria-hidden="true" /></button></td></tr>)}</tbody></table>}</SortableRows>{!requests.length && <p className="material-orders-empty">Nenhum pedido de material.</p>}</div>
      {materialEntryError && !materialEntry && <p role="alert" className="workflow-error">{materialEntryError}</p>}
      {requestListError && <p role="alert" className="workflow-error">{requestListError}</p>}
    </main>
    {materialEntry && <StockEntryModal key={materialEntry.receiptId} stock="factory" first={materialEntry} onClose={() => setMaterialEntry(null)} onSaved={materialEntered} />}
    {manualInventory && <MaterialRequestModal inventory={manualInventory} onSave={saveManualRequest} onClose={() => setManualInventory(null)} />}
    {historyRequest && <MaterialRequestHistoryModal request={historyRequest} loadHistory={loadMaterialRequestHistory} onClose={() => setHistoryRequest(null)} />}
    {rejectingRequest && <RejectMaterialRequestModal request={rejectingRequest} onConfirm={rejectMaterialRequest} onClose={() => setRejectingRequest(null)} />}
    {entryToast && <p className="app-toast" role="status"><CircleCheck size={16} aria-hidden="true" />{entryToast}</p>}
  </div>
}

// The offer an OS came from (its requesters and buyer are shown in the OS header).
const linkedOffer = (offers, orders, code) => { const offerId = orders.find((order) => order.code === code)?.offerId; return offerId ? (offers || []).find((offer) => offer.id === offerId) : undefined }

// The OS with its actions. The Ordem de serviço screen and the planning block (Ver OS) show the same view.
// `orders`: every OS, for the other OS of the same offer (an offer with several items has one per item).
function OrderPanel({ code: selectedOrderCode, order: selectedOrder, offer, orders = [], loading, onRefresh, onBack, onReopened }) {
  const [stageNamesInput, setStageNamesInput] = useState('')
  const [operationError, setOperationError] = useState('')
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    setStageNamesInput('')
    setOperationError('')
  }, [selectedOrderCode])
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const operation = selectedOrder?.operation
  const activeMs = operation ? operationElapsed(operation, now) : 0
  const seconds = Math.floor(activeMs / 1000)
  const activeTime = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60].map((part) => String(part).padStart(2, '0')).join(':')

  async function configureStages() {
    const stages = stageNamesInput.split(',').map((name) => name.trim()).filter(Boolean)
    try {
      await apiRequest(`/api/operations/orders/${encodeURIComponent(selectedOrderCode)}/stages`, jsonOptions('PUT', { stages }))
      await onRefresh()
      setOperationError('')
    } catch (error) { setOperationError(error.message) }
  }

  async function interruptSession(reason, sessionId) {
    await apiRequest(`/api/operations/orders/${encodeURIComponent(selectedOrderCode)}/interrupt`, jsonOptions('POST', { reason, sessionId }))
    setOperationError('')
    try { await onRefresh() } catch (error) { setOperationError(error.message) }
  }
  async function editOrder(draft) {
    await apiRequest(`/api/operations/orders/${encodeURIComponent(selectedOrderCode)}`, jsonOptions('PUT', draft))
    setOperationError('')
    try { await onRefresh() } catch (error) { setOperationError(error.message) }
  }
  // `options.receivables` is what the user chose for the accounts receivable posted for the OS ('keep' or 'delete').
  async function reopenOrder(options) {
    await apiRequest(`/api/operations/orders/${encodeURIComponent(selectedOrderCode)}/reopen`, jsonOptions('POST', options || {}))
    setOperationError('')
    try { await onRefresh() } catch (error) { setOperationError(error.message) }
    onReopened(selectedOrderCode)
  }
  // Added in Ver OS or Editar OS, the file is only of this OS; one for all the OS of the offer is added in Ver oferta (2026-12-29).
  async function uploadOrderAttachment(file) {
    await uploadOfferAttachment(selectedOrder.offerId, file, selectedOrder.offerItem?.id)
    try { await onRefresh() } catch (error) { setOperationError(error.message) }
  }
  async function editEventTime(eventId, at) {
    await apiRequest(`/api/operations/orders/${encodeURIComponent(selectedOrderCode)}/events/${encodeURIComponent(eventId)}/time`, jsonOptions('PUT', { at }))
    onRefresh().catch(() => {})
  }
  async function addOperationEvent(body) {
    await apiRequest(`/api/operations/orders/${encodeURIComponent(selectedOrderCode)}/events`, jsonOptions('POST', body))
    onRefresh().catch(() => {})
  }
  return selectedOrder ? <OrderDetails key={selectedOrder.code} order={selectedOrder} offer={offer} offerOrders={selectedOrder.offerItem ? orders.filter((order) => order.offerId === selectedOrder.offerId) : []} activeTime={activeTime} stageNamesInput={stageNamesInput} onChangeStages={setStageNamesInput} onConfigureStages={configureStages} onInterrupt={interruptSession} onEdit={editOrder} onReopen={reopenOrder} onUpload={uploadOrderAttachment} onEditEventTime={editEventTime} onAddEvent={addOperationEvent} onRefresh={onRefresh} operationError={operationError} onBack={onBack} Icon={Icon} />
        : <div className="os-missing"><p role="status">{loading ? 'Carregando a ordem de serviço...' : 'Ordem de serviço não encontrada.'}</p>{!loading && <button className="os-button" type="button" onClick={onBack}><Icon name="collapse" />Voltar</button>}</div>
}

// The OS has its own screen, opened from the service panels, offers and material requests.
// "Ver oferta" (OfferOverview.jsx): to read, opened from the list, the details or Fazer proposta; once accepted, it also takes
// new attachments, which go to all the OS of the offer.
function OfferOverviewScreen({ collapsed, onToggle, activeNav, onNavigate, onLogout, tabs, onCloseTab, onReorderTabs, offer, orders, showHistory, onSelectOrder, onRefresh, onBack, loading }) {
  return <div className="dashboard-shell orders-shell orders-shell--detail">
    <Sidebar collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} />
    <main className="orders-main"><WorkspaceTabs tabs={tabs} activeNav={activeNav} onNavigate={onNavigate} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} />
      <div className="orders-header"><h1>Oferta</h1></div>
      {offer ? <OfferOverview key={offer.id} offer={offer} orders={orders} showHistory={showHistory} onSelectOrder={onSelectOrder} onUpload={(file) => uploadOfferAttachment(offer.id, file)} onRefresh={onRefresh} onBack={onBack} BackIcon={<Icon name="collapse" />} />
        : <div className="os-missing"><p role={loading ? 'status' : 'alert'}>{loading ? 'Carregando oferta...' : 'Esta oferta não está mais na lista.'}</p>{!loading && <button className="os-button" type="button" onClick={onBack}>Voltar</button>}</div>}
    </main>
  </div>
}

function OrderScreen({ collapsed, onToggle, activeNav, onNavigate, onLogout, tabs, onCloseTab, onReorderTabs, offers, orders, selectedOrderCode, onRefresh, onBack, onReopened, workflowLoading }) {
  return <div className="dashboard-shell orders-shell orders-shell--detail">
    <Sidebar collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} />
    <main className="orders-main"><WorkspaceTabs tabs={tabs} activeNav={activeNav} onNavigate={onNavigate} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} />
      <div className="orders-header"><h1>Ordem de serviço</h1></div>
      <OrderPanel code={selectedOrderCode} order={orders.find((order) => order.code === selectedOrderCode)} offer={linkedOffer(offers, orders, selectedOrderCode)} orders={orders} loading={workflowLoading} onRefresh={onRefresh} onBack={onBack} onReopened={onReopened} />
    </main>
  </div>
}

function AdminServicesView({ collapsed, onToggle, activeNav, onNavigate, onLogout, tabs, onCloseTab, onReorderTabs, orders, offers = [], onSelectOrder, onRefresh, workflowError, highlightCode, initialFilter, userId }) {
  const completedView = activeNav === 'Serviços concluídos'
  // Search, filters and order stay as they were when the person comes back (from Ver OS, from another tab).
  const cityOf = useClientCity()
  const listScreen = completedView ? 'services-completed' : 'services-panel'
  const [search, setSearch] = useSavedState(listScreen, 'search', '')
  // The Início may open the panel on a filter (OS atrasadas › Ver todas: Atrasado).
  const [filter, setFilter] = useSavedState(listScreen, 'filter', 'all', initialFilter || null)
  const [collaborator, setCollaborator] = useSavedState(listScreen, 'collaborator', '')
  const [sort, setSort] = useSavedState(listScreen, 'sort', null)
  // Filtros (2026-12-15, src/workFilters.js), as on Ofertas: they add to the tabs, the collaborator and the search. The Modo de
  // exibição (the TV of the factory) shows the production without them.
  const filterScreen = completedView ? 'completed' : 'services'
  const [savedAdvanced, setAdvanced] = useSavedState(listScreen, 'advanced', emptyWorkFilters)
  const advanced = useMemo(() => normalizeWorkFilters(savedAdvanced, filterScreen), [savedAdvanced, filterScreen])
  const factsByCode = useMemo(() => new Map(orders.map((order) => [order.code, orderFacts(order, offers)])), [orders, offers])
  const screenFacts = useMemo(() => (completedView ? servicePanelOrders(orders, true) : orders).map((order) => factsByCode.get(order.code)), [orders, completedView, factsByCode])
  const [exporting, setExporting] = useState('')
  const [exportNotice, setExportNotice] = useState(null)
  const [now, setNow] = useState(Date.now())
  // The blocks "Não faturado" and "Faturado" start open; whoever collapses one finds it collapsed again (this browser,
  // this account).
  const invoiceOpenKey = `gmac-invoice-block-open:${userId ?? ''}`, invoicedOpenKey = `gmac-invoiced-block-open:${userId ?? ''}`
  const [invoiceOpen, setInvoiceOpen] = useState(() => { try { return localStorage.getItem(invoiceOpenKey) !== 'false' } catch { return true } })
  const toggleInvoice = () => setInvoiceOpen((current) => { try { localStorage.setItem(invoiceOpenKey, String(!current)) } catch { /* only not remembered */ } return !current })
  const [invoicedOpen, setInvoicedOpen] = useState(() => { try { return localStorage.getItem(invoicedOpenKey) !== 'false' } catch { return true } })
  const approvedOpenKey = `gmac-approved-label-block-open:${userId ?? ''}`
  const [approvedOpen, setApprovedOpen] = useState(() => { try { return localStorage.getItem(approvedOpenKey) !== 'false' } catch { return true } })
  const toggleApproved = () => setApprovedOpen((current) => { try { localStorage.setItem(approvedOpenKey, String(!current)) } catch { /* only not remembered */ } return !current })
  const toggleInvoiced = () => setInvoicedOpen((current) => { try { localStorage.setItem(invoicedOpenKey, String(!current)) } catch { /* only not remembered */ } return !current })
  // "Não faturado" (until 2026-12-04 "Aguardando NF-e") asks for the NF-e of the OS (OrderInvoiceModal): attaching it generates the account receivable and
  // concludes the OS. An etiqueta opens the window of its quote first (LabelQuoteModal); "Concluir OS" there asks for it.
  const [invoiceCode, setInvoiceCode] = useState(null)
  const [labelCode, setLabelCode] = useState(null)
  const openCompleted = (code) => orders.find((order) => order.code === code)?.labelQuote ? setLabelCode(code) : setInvoiceCode(code)
  // The notice "Etiqueta aprovada" opens the window of the quote on its filter, from any screen: the OS waits in the session
  // until the list, read again, has it. Meanwhile concluded or reopened, it opens in Ver OS.
  const [noticeCode, setNoticeCode] = useState(null)
  useEffect(() => {
    if (completedView) return undefined
    let active = true
    const open = (code) => { if (!code) return; sessionStorage.removeItem(labelOpenKey); Promise.resolve(onRefresh?.()).catch(() => {}).then(() => { if (active) setNoticeCode(code) }) }
    open(sessionStorage.getItem(labelOpenKey))
    const listen = ({ detail }) => open(detail)
    window.addEventListener(labelOpenKey, listen)
    return () => { active = false; window.removeEventListener(labelOpenKey, listen) }
  }, [])
  useEffect(() => {
    const order = noticeCode && orders.find((item) => item.code === noticeCode)
    if (!order) return
    setNoticeCode(null)
    if (!order.labelQuote || !awaitingInvoice(order) || order.operation.completionAcknowledgedAt) { onSelectOrder(order.code); return }
    setSearch('')
    setFilter(approvedLabel(order) ? 'label-approved' : 'completed')
    setLabelCode(order.code)
  }, [noticeCode, orders])
  const displayRef = useRef(null)
  const [displayMode, setDisplayMode] = useState(false)
  const [displayError, setDisplayError] = useState('')
  // Modo de exibição: the list rolls by itself, and starts from its own order whatever header was chosen before.
  const listRef = useRef(null)
  const [rolling, toggleRolling] = useAutoScroll(listRef, displayMode)
  const [displaySort, setDisplaySort] = useState(null)
  useEffect(() => { setDisplaySort(null) }, [displayMode])
  const ownOrder = displayMode && !completedView
  const listSort = ownOrder ? displaySort : sort
  const [pendingInspectionCode, setPendingInspectionCode] = useState(null)
  // "Concluir atividades do Operador": the OS whose completion is being confirmed.
  const [completingCode, setCompletingCode] = useState(null)
  const completingOrder = orders.find((order) => order.code === completingCode)
  const inspectedOrder = orders.find((order) => order.code === pendingInspectionCode)
  const inspectedMaterials = pendingOrderMaterials(inspectedOrder)
  // An OS that was just reopened is brought into view (once, when the panel opens).
  useEffect(() => { if (highlightCode) document.querySelector('.admin-os-row--reopened')?.scrollIntoView({ block: 'nearest' }) }, [])
  useEffect(() => {
    const panel = displayRef.current
    const sync = () => setDisplayMode(document.fullscreenElement === panel)
    document.addEventListener('fullscreenchange', sync)
    return () => { document.removeEventListener('fullscreenchange', sync); if (document.fullscreenElement === panel) document.exitFullscreen().catch(() => {}) }
  }, [])
  async function toggleDisplayMode() {
    setDisplayError('')
    try {
      if (document.fullscreenElement === displayRef.current) await document.exitFullscreen()
      else await displayRef.current.requestFullscreen()
    } catch { setDisplayError('Não foi possível abrir a tela cheia neste navegador.') }
  }
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const labels = { waiting: 'Aguardando', running: 'Em execução', paused: 'Pausado', stage_done: 'Etapa concluída', finalizing: 'Finalizando', completed: 'Concluído' }
  const totalTime = (operation) => operationElapsed(operation, now)
  const deadlineState = (order) => panelDeadline(order, now)
  const panelOrders = servicePanelOrders(orders, completedView)
  // The deadline filters follow the production only: an OS waiting for its NF-e is in its own block (and filter).
  // "Em andamento" (2026-12-16): only the production, without the blocks Não faturado and Faturado.
  const matchesFilter = (order, key) => key === 'all' || (key === 'completed' ? awaitingInvoice(order) && !approvedLabel(order) : key === 'label-approved' ? approvedLabel(order) : order.operation.status !== 'completed' && (key === 'in-progress' || deadlineState(order).key === key))
  // Finished services: everyone who worked on the OS, to filter by employee.
  const collaboratorOptions = completedView ? [...new Map(panelOrders.flatMap((order) => (order.collaborators || []).map((person) => [person.id, person.name])))].sort((left, right) => left[1].localeCompare(right[1], 'pt-BR')) : []
  const completionTime = (order) => [order.operation.completedAt, order.operation.completionAcknowledgedAt, order.createdAt].map((value) => Date.parse(value)).find(Number.isFinite)
  // Same magnifier as Ofertas e serviços (src/workSearch.js): quote number and attachments too, the offer's included.
  const workSearch = createWorkSearch(offers, orders)
  // The Modo de exibição (TV of the factory) shows only the production: the blocks of the billing and their filters are hidden.
  const shownFilter = displayMode && ['completed', 'invoiced', 'label-approved'].includes(filter) ? 'all' : filter
  const passes = (order, filters) => displayMode || matchesWorkFilters(factsByCode.get(order.code), filters)
  const foundWith = (filters) => panelOrders.filter((order) => matchesFilter(order, shownFilter) && (!completedView || !collaborator || (order.collaborators || []).some((person) => person.id === collaborator)) && workSearch.order(order, search) && passes(order, filters))
  const found = foundWith(advanced)
  const matching = completedView ? found : found.filter((order) => !awaitingInvoice(order))
  const invoiceOrders = completedView || displayMode ? [] : found.filter((order) => awaitingInvoice(order) && !approvedLabel(order))
  const invoiceOnly = !completedView && shownFilter === 'completed'
  // "Etiqueta aprovada" (2026-12-29): the etiquetas whose quote was saved, out of "Não faturado", with Todos or their own filter.
  const approvedOrders = completedView || displayMode ? [] : found.filter(approvedLabel)
  const approvedOnly = !completedView && shownFilter === 'label-approved'
  const offerOf = (order) => offers.find((offer) => offer.id === order.offerId) || null
  // "Faturado" (2026-12-04): the OS concluded in the last 30 days, below "Não faturado", with Todos or its own filter.
  const invoicedAll = completedView || displayMode ? [] : recentlyInvoiced(orders, now)
  const invoicedOnly = !completedView && shownFilter === 'invoiced'
  const invoicedWith = (filters) => ['all', 'invoiced'].includes(shownFilter) ? invoicedAll.filter((order) => workSearch.order(order, search) && passes(order, filters)) : []
  const invoicedOrders = invoicedWith(advanced)
  // How many the window of the Filtros would leave on the screen (every block), while they are being chosen.
  const previewServices = (draft) => foundWith(draft).length + invoicedWith(draft).length
  // Headers of the finished services sort the table: numbers and dates start from the largest, text from A to Z.
  const sortValues = { code: (order) => order.code, company: (order) => order.company || '', collaborators: collaboratorNames, pieces: (order) => currentPieceProgress(order.operation, order.quantity).completedPieces, active: (order) => totalTime(order.operation), completion: (order) => completedView ? completionTime(order) || 0 : Date.parse(order.deliveryDeadline || order.deadline) || 0, stage: (order) => currentPieceProgress(order.operation, order.quantity).stages.find((stage) => !stage.filled)?.name || '', progress: (order) => currentPieceProgress(order.operation, order.quantity).completedPieces / (Number(order.quantity) || 1), status: (order) => order.operation?.status || '', purchase: (order) => order.purchaseOrders?.length || 0 }
  const largestFirst = new Set(['code', 'pieces', 'progress', 'active', 'completion', 'purchase'])
  const sortBy = (key) => (ownOrder ? setDisplaySort : setSort)((current) => ({ key, direction: current?.key === key ? -current.direction : largestFirst.has(key) ? -1 : 1 }))
  const sorted = listSort ? [...matching].sort((left, right) => { const a = sortValues[listSort.key](left), b = sortValues[listSort.key](right); return listSort.direction * (typeof a === 'number' ? a - b : String(a).localeCompare(String(b), 'pt-BR', { numeric: true })) || left.code.localeCompare(right.code) }) : matching
  const header = (label, key) => key ? <th key={label} aria-sort={listSort?.key === key ? listSort.direction === 1 ? 'ascending' : 'descending' : 'none'}><button className="admin-os-sort" type="button" onClick={() => sortBy(key)}>{label}{listSort?.key !== key ? <ArrowUpDown size={12} aria-hidden="true" /> : listSort.direction === 1 ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" />}</button></th> : <th key={label}>{label}</th>
  // A chosen header decides the order (emergencies stay highlighted in their row); without one, emergencies come first
  // while the work is in progress and finished services keep their order.
  const visible = completedView || listSort ? sorted : ownOrder ? displayOrder(matching) : emergenciesFirst(matching)
  // Exportar (2026-12-15), as on Ofertas: what is on the screen, each block in its own order (the list, Não faturado, Faturado).
  const exportSections = () => {
    const row = (block) => (order) => serviceExportRow(order, { now, completed: completedView, block, city: cityOf(order.cnpj) || '', offer: offerOf(order) })
    if (completedView) return [{ name: 'Serviços concluídos', rows: visible.map(row('')) }]
    return [
      ...(!invoiceOnly && !invoicedOnly && !approvedOnly ? [{ name: 'Em produção', rows: visible.map(row('')) }] : []),
      ...(invoiceOrders.length ? [{ name: 'Não faturado', rows: invoiceWaitingRows(invoiceOrders, readListState('services-panel', 'invoice-sort', null), now).map(row('invoice')) }] : []),
      ...(approvedOrders.length ? [{ name: labelApprovedText, rows: invoiceWaitingRows(approvedOrders, readListState('services-panel', 'approved-sort', null), now).map(row('approved')) }] : []),
      ...(invoicedOrders.length ? [{ name: 'Faturado (últimos 30 dias)', rows: invoicedRows(invoicedOrders, readListState('services-panel', 'invoiced-sort', null)).map(row('invoiced')) }] : []),
    ]
  }
  const shownCount = (completedView || (!invoiceOnly && !invoicedOnly && !approvedOnly) ? visible.length : 0) + invoiceOrders.length + approvedOrders.length + invoicedOrders.length
  async function exportList(kind) {
    setExporting(kind === 'png' ? 'Gerando a imagem...' : 'Gerando PDF...'); setExportNotice(null)
    try {
      const tabs = Object.fromEntries([['all', 'Todos'], ['in-progress', 'Em andamento'], ...deadlineCategories, ['completed', 'Não faturado'], ['invoiced', 'Faturado'], ['label-approved', labelApprovedText], ['open', 'Abertas'], ['waiting', 'Aguardando'], ['running', 'Em execução'], ['paused', 'Pausadas'], ['stage_done', 'Etapa concluída'], ['finalizing', 'Finalizando']])
      const headers = { code: 'OS / Serviço', company: 'Cliente', collaborators: 'Colaboradores', stage: 'Etapa atual', pieces: 'Peças concluídas', progress: 'Progresso', active: 'Tempo ativo', completion: completedView ? 'Conclusão' : 'Tempo restante', status: 'Status', purchase: 'Anexos administrativos' }
      const chips = describeWorkFilters(advanced, filterScreen).map((chip) => chip.text)
      const filters = [
        completedView ? (collaborator ? `Colaborador: ${collaboratorOptions.find(([id]) => id === collaborator)?.[1] || ''}` : 'Filtro: todos os serviços concluídos') : `Filtro: ${tabs[filter] || 'Todos'}`,
        search.trim() && `Busca: “${search.trim()}”`,
        chips.length > 0 && `Filtros: ${chips.join(' · ')}`,
        listSort ? `Ordem: ${headers[listSort.key]} (${listSort.direction === 1 ? 'crescente' : 'decrescente'})` : completedView ? 'Ordem: a da tela, a conclusão mais recente primeiro' : 'Ordem: a da tela, com as emergências primeiro',
      ].filter(Boolean)
      const message = await exportServiceList(kind, { completed: completedView, sections: exportSections(), filters })
      if (message) setExportNotice({ text: message })
    } catch (caught) { setExportNotice({ text: caught.message, error: true }) } finally { setExporting('') }
  }
  async function completeOperator(code) {
    await apiRequest(`/api/operations/orders/${encodeURIComponent(code)}/admin-complete`, jsonOptions('POST', {}))
    setCompletingCode(null)
    await onRefresh()
  }
  return <div className={`dashboard-shell admin-os-shell${completedView ? ' admin-os-shell--completed' : ''}`}>
    <Sidebar collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} />
    <main className="dashboard-main admin-os-main" ref={displayRef}>
      <WorkspaceTabs tabs={tabs} activeNav={activeNav} onNavigate={onNavigate} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} />
      {/* Modo de exibição next to the search, in the top right corner; while it is on, the clock shows beside it. */}
      <div className="dashboard-header"><div><h1>{completedView ? 'Serviços concluídos' : 'Painel de serviços em andamento'}</h1></div><div className="admin-os-header-tools"><label className="global-search"><Icon name="search" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={workSearchPlaceholder} aria-label="Buscar serviços" /></label><div className="admin-os-display-controls">{displayMode && <time>{new Date(now).toLocaleString('pt-BR', { timeZone: 'America/Bahia' })}</time>}{displayMode && <button type="button" aria-pressed={rolling} onClick={toggleRolling}><ArrowDownUp size={18} aria-hidden="true" />Rolagem: {rolling ? 'ligada' : 'desligada'}</button>}<button type="button" onClick={toggleDisplayMode}>{displayMode ? <Minimize2 size={18} /> : <Monitor size={18} />}{displayMode ? 'Sair do modo de exibição' : 'Modo de exibição'}</button></div></div></div>
      {workflowError && <p className="workflow-error" role="alert">{workflowError}</p>}
      {!completedView && <div className="admin-os-filters deadline-filters">{[['all', 'Todos'], ...(displayMode ? [] : [['in-progress', 'Em andamento']]), ...deadlineCategories, ...(displayMode ? [] : [['completed', 'Não faturado'], ['invoiced', 'Faturado'], ['label-approved', labelApprovedText]])].map(([key, label]) => <button className={filter === key ? 'selected' : ''} type="button" key={key} onClick={() => setFilter(key)}><span className={`admin-os-filter-icon admin-os-filter-icon--${key}`} aria-hidden="true">{key === 'all' ? '◉' : key === 'in-progress' ? '►' : ['at-deadline', 'late'].includes(key) ? '!' : key === 'completed' ? '✓' : key === 'invoiced' ? '$' : key === 'label-approved' ? <Tag size={13} /> : '●'}</span>{label}<strong>{key === 'invoiced' ? invoicedAll.length : panelOrders.filter((order) => matchesFilter(order, key)).length}</strong></button>)}</div>}
      {!completedView && <div className="admin-os-filters">{[['open', 'Abertas'], ['waiting', 'Aguardando'], ['running', 'Em execução'], ['paused', 'Pausadas'], ['stage_done', 'Etapa concluída'], ['finalizing', 'Finalizando'], ['completed', 'Concluídas']].map(([key, label]) => <button className={filter === key ? 'selected' : ''} type="button" key={key} onClick={() => setFilter(key)}>{label}<strong>{orders.filter((order) => key === 'open' ? order.operation.status !== 'completed' : order.operation.status === key).length}</strong></button>)}</div>}
      {completedView && <div className="admin-os-collaborator-filter"><label>Colaborador<select aria-label="Filtrar por colaborador" value={collaborator} onChange={(event) => setCollaborator(event.target.value)}><option value="">Todos</option>{collaboratorOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>{collaborator && <span>{visible.length} {visible.length === 1 ? 'serviço' : 'serviços'}</span>}</div>}
      {!displayMode && <div className="admin-os-list-tools"><WorkFilterChips screen={filterScreen} filters={advanced} onChange={setAdvanced} /><WorkFiltersButton screen={filterScreen} filters={advanced} onChange={setAdvanced} facts={screenFacts} preview={previewServices} /><ExportMenu options={listExports} busy={exporting} disabled={Boolean(exporting) || !shownCount} title="Baixa as OS que estão na tela, com o filtro, a busca e a ordem escolhidos" onExport={exportList} /></div>}
      {exportNotice && !displayMode && <p className={`admin-os-export-notice${exportNotice.error ? ' admin-os-export-notice--error' : ''}`} role={exportNotice.error ? 'alert' : 'status'}>{exportNotice.text}<button type="button" aria-label="Fechar aviso" onClick={() => setExportNotice(null)}>×</button></p>}
      {!invoiceOnly && !invoicedOnly && !approvedOnly && <div className="admin-os-table-wrap" ref={listRef}><table className="admin-os-table"><thead><tr>{header('OS / Serviço', 'code')}{header('Cliente', 'company')}{completedView && header('Colaboradores', 'collaborators')}{header('Etapa atual', 'stage')}{header('Peças concluídas', 'pieces')}{!completedView && header('Progresso', 'progress')}{header('Tempo ativo', 'active')}{header(completedView ? 'Conclusão' : 'Tempo restante', 'completion')}{header('Status', 'status')}{completedView && header('Anexos administrativos', 'purchase')}<th></th></tr></thead><tbody>{visible.map((order) => <ServicePanelRow key={order.code} order={order} now={now} completedView={completedView} highlighted={order.code === highlightCode} invoiceNumbers={!displayMode} city={cityOf(order.cnpj)} onSelectOrder={onSelectOrder} onMaterialAlert={setPendingInspectionCode} onCompletedStatus={openCompleted} onCompleteOperator={setCompletingCode} />)}</tbody></table>{!visible.length && <p className="admin-os-empty">{completedView ? 'Nenhum serviço concluído encontrado.' : 'Nenhuma OS real encontrada para este filtro.'}</p>}</div>}
      {!completedView && !displayMode && (invoiceOrders.length > 0 || invoiceOnly) && <InvoiceWaitingBlock orders={invoiceOrders} cityOf={cityOf} now={now} open={invoiceOpen} onToggle={toggleInvoice} onSelectOrder={onSelectOrder} onCompletedStatus={openCompleted} onMaterialAlert={setPendingInspectionCode} />}
      {!completedView && !displayMode && (approvedOrders.length > 0 || approvedOnly) && <InvoiceWaitingBlock approved orders={approvedOrders} offerOf={offerOf} cityOf={cityOf} now={now} open={approvedOpen} onToggle={toggleApproved} onSelectOrder={onSelectOrder} onCompletedStatus={openCompleted} onMaterialAlert={setPendingInspectionCode} />}
      {!completedView && !displayMode && (invoicedOrders.length > 0 || invoicedOnly) && <InvoicedBlock orders={invoicedOrders} cityOf={cityOf} open={invoicedOpen} onToggle={toggleInvoiced} onSelectOrder={onSelectOrder} />}
      {completedView ? <div className="admin-os-summary admin-os-summary--completed"><div><strong>{panelOrders.length}</strong><span>Serviços concluídos</span></div><div><strong>{panelOrders.reduce((total, order) => total + currentPieceProgress(order.operation, order.quantity).completedPieces, 0)}</strong><span>Peças concluídas</span></div><div><strong>{panelDuration(panelOrders.reduce((total, order) => total + totalTime(order.operation), 0))}</strong><span>Tempo ativo somado</span></div></div> : <div className="admin-os-summary"><div><strong>{orders.filter((order) => order.operation.status !== 'completed').length}</strong><span>OS abertas</span></div><div><strong>{orders.filter((order) => order.operation.status === 'running' || order.operation.status === 'finalizing').length}</strong><span>Em execução</span></div><div><strong>{panelDuration(orders.reduce((total, order) => total + totalTime(order.operation), 0))}</strong><span>Tempo ativo somado</span></div><div><strong>{orders.filter((order) => order.operation.status === 'completed').length}</strong><span>Concluídas</span></div></div>}
      {displayError && <p className="workflow-error" role="alert">{displayError}</p>}
      {completingOrder && <CompleteOperatorModal key={completingOrder.code} order={completingOrder} onConfirm={completeOperator} onClose={() => setCompletingCode(null)} />}
      {invoiceCode && <OrderInvoiceModal key={invoiceCode} code={invoiceCode} onClose={() => setInvoiceCode(null)} onDone={async () => { setInvoiceCode(null); await onRefresh() }} />}
      {labelCode && <LabelQuoteModal key={labelCode} code={labelCode} onClose={() => { setLabelCode(null); onRefresh?.() }} onConclude={(code) => { setLabelCode(null); setInvoiceCode(code) }} />}
      {inspectedOrder && inspectedMaterials.length > 0 && <PendingMaterialsModal orderCode={inspectedOrder.code} materials={inspectedMaterials} onClose={() => setPendingInspectionCode(null)} onOpenRequest={() => { setPendingInspectionCode(null); onNavigate('Pedidos', { orderCode: inspectedOrder.code }) }} />}
    </main>
  </div>
}

function Dashboard({ user, onUpdateUser, collapsed, onToggle, activeNav, onNavigate, onLogout, tabs, onCloseTab, onReorderTabs, offers, orders, selectedOfferId, selectedOrderCode, onRefresh, onSelectOffer, onViewOffer, onCloseOffer, offerView, onSelectOrder, onCloseOrder, onOrderReopened, reopenedCode, onOpenPayables, payableFilters, workflowError, workflowLoading, materialRequestTarget, onRequestLocated, panelFilter }) {
  const toolProps = { Sidebar, WorkspaceTabs, navigationProps: { collapsed, onToggle, activeNav, onNavigate, onLogout, tabs, onCloseTab, onReorderTabs } }
  // The "i" of Clientes, Solicitantes and Compradores shows their OS and offers (src/RegistryWorkModal.jsx).
  const workProps = { offers, orders, onRefresh, onSelectOrder, onViewOffer }
  // Fornecedores: the "i" lists the accounts payable of the supplier, which the administrative employees do not see.
  if (['Contas a Pagar', 'Business Intelligence', 'Fornecedores'].includes(activeNav)) return <PayablesScreen {...toolProps} accountFilters={payableFilters} canSeeAccounts={user?.role !== 'staff'} mode={{ 'Contas a Pagar': 'accounts', 'Business Intelligence': 'bi', 'Fornecedores': 'suppliers' }[activeNav]} />
  if (['Grupos de contas', 'Classificações'].includes(activeNav)) return <AccountPlanScreen key={activeNav} {...toolProps} mode={activeNav === 'Grupos de contas' ? 'groups' : 'classifications'} />
  if (activeNav === 'DRE') return <DreScreen {...toolProps} />
  if (activeNav === 'Ajustes da DRE') return <DreAdjustmentsScreen {...toolProps} />
  if (activeNav === 'Notas fiscais recebidas') return <ReceivedInvoicesScreen {...toolProps} />
  if (activeNav === 'Contas a Receber') return <ReceivablesScreen {...toolProps} />
  if (activeNav === 'Tesouraria') return <TreasuryScreen {...toolProps} />
  if (activeNav === 'Fluxo de caixa') return <CashFlowScreen {...toolProps} />
  if (activeNav === 'Baixa em Lote') return <BatchSettlementScreen {...toolProps} />
  if (activeNav === 'Cartões') return <CreditCardsScreen {...toolProps} />
  if (activeNav === 'Conciliação bancária') return <BankStatementsScreen {...toolProps} />
  if (activeNav === 'Relatórios') return <ReportsScreen {...toolProps} />
  if (activeNav === 'Ticket') return <SupportTicketsScreen {...toolProps} />
  if (activeNav === 'Anotações e Tarefas') return <NotesScreen {...toolProps} offers={offers} orders={orders} onSelectOrder={onSelectOrder} onSelectOffer={onSelectOffer} />
  if (activeNav === 'Desenvolvedor' && isDeveloper(user)) return <DeveloperScreen {...toolProps} />
  if (activeNav === 'Patrimônio') return <FixedAssetsScreen {...toolProps} />
  if (activeNav === 'Ferramentas PDF') return <Suspense fallback={<AdminWorkspace {...toolProps} title="Ferramentas PDF"><p>Abrindo as ferramentas...</p></AdminWorkspace>}><PdfToolsScreen {...toolProps} /></Suspense>
  if (activeNav === 'Serviços') return <LaborServicesScreen {...toolProps} onSelectOrder={onSelectOrder} />
  if (activeNav === 'Etapas') return <StagesScreen {...toolProps} />
  if (activeNav === 'Planejamento') return <PlanningScreen {...toolProps} orders={orders} ordersLoading={workflowLoading} renderOrder={(code, back) => <OrderPanel code={code} order={orders.find((order) => order.code === code)} offer={linkedOffer(offers, orders, code)} orders={orders} loading={workflowLoading} onRefresh={onRefresh} onBack={back} onReopened={() => {}} />} />
  if (activeNav === 'Produtividade' && user?.role !== 'staff') return <ProductivityScreen {...toolProps} onSelectOrder={onSelectOrder} />
  if (activeNav === 'Orçamentos Nestlé') return <NestleQuotesScreen {...toolProps} offers={offers} orders={orders} onRefresh={onRefresh} onSelectOrder={onSelectOrder} onSelectOffer={onSelectOffer} onViewOffer={onViewOffer} />
  if (activeNav === 'Setores') return <SimpleRegistryScreen key="sectors" {...toolProps} title="Setores" singular="setor" endpoint="/sectors" nameLabel="Nome do setor" countLabel="Em uso por" count={(item) => [[item.employees, 'funcionário', 'funcionários'], [item.machines, 'máquina', 'máquinas'], [item.laborServices, 'serviço', 'serviços']].filter(([total]) => total).map(([total, one, many]) => `${total} ${total === 1 ? one : many}`).join(' · ') || '—'} />
  if (activeNav === 'Solicitantes') return <RequestersScreen key="requesters" {...toolProps} {...workProps} />
  if (activeNav === 'Compradores') return <RequestersScreen key="buyers" {...toolProps} {...workProps} kind={contactKinds.buyers} />
  if (activeNav === 'Modelos de e-mail') return <EmailTemplatesScreen {...toolProps} />
  if (activeNav === 'Bancos') return <SimpleRegistryScreen key="banks" {...toolProps} title="Bancos" singular="banco" endpoint="/banks" nameLabel="Nome do banco" fields={[['agency', 'Agência', 20], ['account', 'Conta', 30]]} countLabel="Baixas registradas" count={(item) => item.settlements} />
  if (activeNav === 'CFOP') return <SimpleRegistryScreen key="cfops" {...toolProps} title="CFOP" singular="CFOP" endpoint="/cfops" nameLabel="CFOP" fields={[['description', 'Descrição', 120]]} />
  if (activeNav === 'Razões de pausas') return <SimpleRegistryScreen key="pause-reasons" {...toolProps} title="Razões de pausas" singular="razão de pausa" article="a" endpoint="/pause-reasons" nameLabel="Razão da pausa" chart onSelectOrder={onSelectOrder} />
  if (activeNav === 'Configurações') return <AccountSettings {...toolProps} user={user} onUpdateUser={onUpdateUser} />
  if (activeNav === 'Dashboard') return <AdminHome user={user} orders={orders} offers={offers} workflowError={workflowError} workflowLoading={workflowLoading} onRefresh={onRefresh} onNavigate={onNavigate} onSelectOrder={onSelectOrder} onSelectOffer={onSelectOffer} onOpenPayables={onOpenPayables} loadPayables={user?.role === 'staff' ? null : loadOverviewPayables} loadInventory={loadOverviewInventory} Sidebar={Sidebar} WorkspaceTabs={WorkspaceTabs} navigationProps={{ collapsed, onToggle, activeNav, onLogout, tabs, onCloseTab, onReorderTabs }} />
  if (activeNav === 'Máquinas') return <Machines onSelectOrder={onSelectOrder} collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} tabs={tabs} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} />
  if (activeNav === 'Separado') return <SeparationsScreen {...toolProps} onSelectOrder={onSelectOrder} />
  if (activeNav === 'Estoque Administrativo') return <InventoryScreen key="admin" kind="admin" canLink={user?.role !== 'staff'} collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} tabs={tabs} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} onSelectOrder={onSelectOrder} />
  if (activeNav === 'Estoque') return <InventoryScreen key="factory" canLink={user?.role !== 'staff'} collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} tabs={tabs} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} onSelectOrder={onSelectOrder} />
  if (activeNav === 'Calculadora de pesos e medidas') return <Calculator collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} tabs={tabs} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} />
  if (activeNav === 'Funcionários') return <RegistrationScreen key="employee" kind="employee" collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} tabs={tabs} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} onSelectOrder={onSelectOrder} />
  if (activeNav === 'Administradores') return <RegistrationScreen key="admin" kind="admin" collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} tabs={tabs} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} />
  if (activeNav === 'Clientes') return <RegistrationScreen key="client" kind="client" collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} tabs={tabs} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} offers={offers} orders={orders} onRefresh={onRefresh} onSelectOrder={onSelectOrder} onViewOffer={onViewOffer} />
  if (activeNav === 'Ofertas e serviços') return <Offers orders={orders} collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} tabs={tabs} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} offers={offers} onRefresh={onRefresh} onSelectOffer={onSelectOffer} onViewOffer={onViewOffer} onSelectOrder={onSelectOrder} workflowError={workflowError} user={user} />
  if (activeNav === 'Oferta') return <OfferOverviewScreen collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} tabs={tabs} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} offer={offers.find((item) => item.id === offerView.id)} orders={orders} showHistory={offerView.showHistory} loading={workflowLoading} onSelectOrder={onSelectOrder} onRefresh={onRefresh} onBack={onCloseOffer} />
  if (activeNav === 'Detalhes da oferta') return <OfferDetailsV2 collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} tabs={tabs} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} offer={offers.find((item) => item.id === selectedOfferId)} onRefresh={onRefresh} onSelectOrder={onSelectOrder} onViewHistory={() => onViewOffer(selectedOfferId, { showHistory: true })} />
  if (activeNav === 'Fazer proposta') return <ProposalBuilder collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} tabs={tabs} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} offer={offers.find((item) => item.id === selectedOfferId)} onRefresh={onRefresh} onSelectOrder={onSelectOrder} onViewHistory={() => onViewOffer(selectedOfferId, { showHistory: true })} />
  if (activeNav === 'Pedidos') return <OrdersScreen collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} tabs={tabs} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} offers={offers} orders={orders} onSelectOffer={onSelectOffer} onSelectOrder={onSelectOrder} onRefresh={onRefresh} materialRequestTarget={materialRequestTarget} onRequestLocated={onRequestLocated} />
  if (activeNav === 'Ordem de serviço') return <OrderScreen collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} tabs={tabs} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} offers={offers} orders={orders} selectedOrderCode={selectedOrderCode} onRefresh={onRefresh} onBack={onCloseOrder} onReopened={onOrderReopened} workflowLoading={workflowLoading} />
  return <AdminServicesView key={activeNav} offers={offers} highlightCode={reopenedCode} collapsed={collapsed} onToggle={onToggle} activeNav={activeNav} onNavigate={onNavigate} onLogout={onLogout} tabs={tabs} onCloseTab={onCloseTab} onReorderTabs={onReorderTabs} orders={orders} onSelectOrder={onSelectOrder} onRefresh={onRefresh} workflowError={workflowError} initialFilter={activeNav === 'Serviços em andamento' ? panelFilter : null} userId={user?.id} />
}
// The label of an asset read by a phone (src/fixedAssetLink.js): its number waits for the login.
keepAssetLink()
function App() {
  const [cpf, setCpf] = useState('')
  const [operatorUsername, setOperatorUsername] = useState('')
  const [loginMode, setLoginMode] = useState('admin')
  const [recovering, setRecovering] = useState(false)
  const [testLoginEnabled, setTestLoginEnabled] = useState(null)
  const [operatorToken, setOperatorToken] = useState(() => window.sessionStorage.getItem('gmac-operator-token'))
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [messageError, setMessageError] = useState(false)
  const [isDashboard, setIsDashboard] = useState(false)
  useUserActivity(isDashboard || Boolean(operatorToken))
  // Commemorative look of the login and of the tab icon today, or null.
  const season = useLoginSeason()
  // Birthday screen after the login ({ name, user, token }): the portal opens when the person goes on.
  const [birthday, setBirthday] = useState(null)
  const [adminUser, setAdminUser] = useState(null)
  // The stages come from "Etapas": loaded once signed in (this device's last copy first), and every screen is drawn again
  // when they change.
  const [, setStageVersion] = useState(0)
  useEffect(() => onStageCatalogChange(() => setStageVersion((value) => value + 1)), [])
  // The API refused the session of this tab (it ended or expired, src/apiSession.js): back to the login, which stops
  // every screen from asking again. Only the token still in use counts (an old request after a new login does not).
  useEffect(() => {
    function expired(event) {
      const token = event.detail?.token
      if (!token) return
      if (token === window.sessionStorage.getItem('gmac-admin-token')) {
        window.sessionStorage.removeItem('gmac-admin-token')
        window.sessionStorage.removeItem('gmac-admin-workspace')
        clearListStates()
        setRestoringSession(false)
        setIsDashboard(false)
        setAdminUser(null)
        setPassword('')
        setMessageError(false)
        setMessage('Sua sessão expirou. Entre novamente.')
      } else if (token === window.sessionStorage.getItem('gmac-operator-token')) {
        window.sessionStorage.removeItem('gmac-operator-token')
        window.sessionStorage.removeItem(operatorEmployeeKey)
        setOperatorToken(null)
        setMessageError(false)
        setMessage('Sua sessão expirou. Entre novamente.')
      }
    }
    window.addEventListener(SESSION_EXPIRED_EVENT, expired)
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, expired)
  }, [])
  useEffect(() => { if (isDashboard) cachedResource('/stages', setStageCatalog).catch(() => {}) }, [isDashboard])
  useEffect(() => {
    if (!operatorToken) return
    const controller = new AbortController()
    apiRequest('/api/stages', {
      signal: controller.signal,
      headers: { Authorization: `Bearer ${operatorToken}` },
    }).then((catalog) => {
      if (!controller.signal.aborted) setStageCatalog(catalog)
    }).catch(() => {})
    return () => controller.abort()
  }, [operatorToken])
  const [restoringSession, setRestoringSession] = useState(() => !operatorToken && Boolean(window.sessionStorage.getItem('gmac-admin-token')))
  const [restoreError, setRestoreError] = useState('')
  const [restoreAttempt, setRestoreAttempt] = useState(0)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [activeNav, setActiveNav] = useState('Dashboard')
  const [openTabs, setOpenTabs] = useState(['Dashboard'])
  const [offers, setOffers] = useState([])
  const [orders, setOrders] = useState([])
  const [payableFilters, setPayableFilters] = useState(null)
  const [selectedOfferId, setSelectedOfferId] = useState(null)
  const [selectedOrderCode, setSelectedOrderCode] = useState(null)
  const [orderOrigin, setOrderOrigin] = useState(null)
  // "Ver oferta": the offer shown, the screen it was opened from and whether it was opened by "Histórico da oferta".
  const [offerView, setOfferView] = useState({ id: null, origin: null, showHistory: false })
  const [reopenedCode, setReopenedCode] = useState(null)
  const [materialRequestTarget, setMaterialRequestTarget] = useState(null)
  // Filter Serviços em andamento opens on, when the Início asks for one (`onNavigate(label, { panelFilter })`).
  const [panelFilter, setPanelFilter] = useState(null)
  const [workflowError, setWorkflowError] = useState('')
  const [workflowLoading, setWorkflowLoading] = useState(true)
  const appearance = useAccountTheme(isDashboard ? adminUser : null, restoringSession)

  useEffect(() => {
    const controller = new AbortController()
    let retryTimer
    async function loadLoginConfig() {
      try {
        const response = await fetch('/api/auth/config', { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) throw new Error('Configuração de acesso indisponível.')
        const data = await response.json()
        if (typeof data.testLoginEnabled !== 'boolean') throw new Error('Configuração de acesso inválida.')
        if (!controller.signal.aborted) setTestLoginEnabled(data.testLoginEnabled)
      } catch {
        if (!controller.signal.aborted) retryTimer = window.setTimeout(loadLoginConfig, 2000)
      }
    }
    loadLoginConfig()
    return () => { controller.abort(); window.clearTimeout(retryTimer) }
  }, [])

  // Going back to a screen finds it at the same scroll it was left (src/savedListState.js): the panel after Ver OS, a tab
  // clicked again. A screen opened for the first time, for another offer or OS or on a filter of the Início starts at its top.
  const screenDetail = activeNav === 'Ordem de serviço' ? selectedOrderCode : ['Detalhes da oferta', 'Fazer proposta'].includes(activeNav) ? selectedOfferId : activeNav === 'Oferta' ? offerView.id : ''
  useScreenScroll(isDashboard ? `${activeNav}|${screenDetail ?? ''}` : null)

  const [readWorkflow] = useState(() => latestOnly(() => Promise.all([apiRequest('/api/offers'), apiRequest('/api/operations/orders')])))
  async function refreshWorkflow() {
    try {
      await readWorkflow(([offersResult, ordersResult]) => { setOffers(offersResult.items); setOrders(ordersResult.items) })
      setWorkflowError('')
    } catch (error) {
      setWorkflowError(`Não foi possível carregar ofertas e OS: ${error.message}`)
      throw error
    } finally { setWorkflowLoading(false) }
  }

  // Only with an administrator session (one being restored): on the login screen these lists would be refused (401), and
  // the first screen after the login reads them itself.
  useEffect(() => { if (!operatorToken && window.sessionStorage.getItem('gmac-admin-token')) refreshWorkflow().catch(() => {}) }, [operatorToken])

  useEffect(() => {
    if (!restoringSession) return undefined
    const controller = new AbortController()
    async function restore() {
      setRestoreError('')
      try {
        const response = await fetch('/api/auth/session', { headers: { Authorization: `Bearer ${window.sessionStorage.getItem('gmac-admin-token') || ''}` }, signal: controller.signal })
        if (response.status === 401) {
          window.sessionStorage.removeItem('gmac-admin-token')
          window.sessionStorage.removeItem('gmac-admin-workspace')
          clearListStates()
          setRestoringSession(false)
          return
        }
        if (!response.ok) throw new Error('Não foi possível restaurar sua sessão. Tente novamente.')
        const { user } = await readBody(response)
        if (!user || user.id == null || !user.name) throw new Error('Não foi possível confirmar sua conta.')
        let workspace
        try { workspace = JSON.parse(window.sessionStorage.getItem('gmac-admin-workspace') || 'null') } catch { workspace = null }
        const validPages = [...navigation.map(([name]) => name), 'Detalhes da oferta', 'Fazer proposta', 'Oferta', 'Ordem de serviço'].filter((name) => (user.role !== 'staff' || !isFinancialPage(name)) && pageAllowed(name, user.role) && (name !== 'Desenvolvedor' || isDeveloper(user)))
        if (String(workspace?.userId) === String(user.id) && validPages.includes(workspace?.activeNav)) {
          setActiveNav(workspace.activeNav)
          setOpenTabs([...new Set([...(Array.isArray(workspace.tabs) ? workspace.tabs.filter((tab) => validPages.includes(tab)) : []), workspace.activeNav])])
          setSidebarCollapsed(Boolean(workspace.collapsed))
          setSelectedOfferId(typeof workspace.offerId === 'string' ? workspace.offerId : null)
          setSelectedOrderCode(typeof workspace.orderCode === 'string' ? workspace.orderCode : null)
          setOrderOrigin(validPages.includes(workspace.orderOrigin) ? workspace.orderOrigin : null)
          setOfferView({ id: typeof workspace.offerView?.id === 'string' ? workspace.offerView.id : null, origin: validPages.includes(workspace.offerView?.origin) ? workspace.offerView.origin : null, showHistory: false })
        }
        setAdminUser(user)
        setIsDashboard(true)
        setRestoringSession(false)
      } catch (error) {
        if (!controller.signal.aborted) setRestoreError(error.message === 'Failed to fetch' ? 'Não foi possível conectar ao servidor. Tente novamente.' : error.message)
      }
    }
    restore()
    return () => controller.abort()
  }, [restoringSession, restoreAttempt])

  useEffect(() => {
    if (!isDashboard || !adminUser || !window.sessionStorage.getItem('gmac-admin-token')) return
    window.sessionStorage.setItem('gmac-admin-workspace', JSON.stringify({ userId: adminUser.id, activeNav, tabs: openTabs, collapsed: sidebarCollapsed, offerId: selectedOfferId, orderCode: selectedOrderCode, orderOrigin, offerView }))
  }, [isDashboard, adminUser, activeNav, openTabs, sidebarCollapsed, selectedOfferId, selectedOrderCode, orderOrigin, offerView])

  useEffect(() => {
    // The screens that show the offers and the OS read them when they open, so what other people did while another screen was
    // open is there at once (2026-12-12: it could take a minute), and then refresh by themselves, as the panel does.
    if (!isDashboard || !workflowScreens.includes(activeNav)) return undefined
    const refresh = () => refreshWorkflow().catch(() => {})
    refresh()
    return pollWhileVisible(refresh, 10000)
  }, [isDashboard, activeNav])

  function selectOffer(id) {
    forgetScroll('Detalhes da oferta')
    setSelectedOfferId(id)
    navigateTo('Detalhes da oferta')
  }

  // "Ver oferta" (from the list) and "Histórico da oferta" (from the details and Fazer proposta).
  function viewOffer(id, { showHistory = false } = {}) {
    forgetScroll('Oferta')
    setOfferView({ id, origin: activeNav === 'Oferta' ? offerView.origin : activeNav, showHistory })
    navigateTo('Oferta')
  }
  // Leaves Ver oferta and returns to the screen it was opened from.
  function closeOffer() {
    const origin = offerView.origin || 'Ofertas e serviços'
    setOpenTabs((current) => { const next = current.filter((tab) => tab !== 'Oferta'); return next.includes(origin) ? next : [...next, origin] })
    setActiveNav(origin)
  }

  // The notice of a saved proposal opens it; the offers are read first, so the screen starts from the values just saved.
  useEffect(() => {
    const openProposal = ({ detail }) => refreshWorkflow().catch(() => {}).then(() => { forgetScroll('Fazer proposta'); setSelectedOfferId(detail); navigateTo('Fazer proposta') })
    window.addEventListener('gmac-proposal-open', openProposal)
    return () => window.removeEventListener('gmac-proposal-open', openProposal)
  }, [adminUser?.role])
  // The notice of the Prazo para enviar a proposta (TCK-0012) opens the offer, read again first.
  useEffect(() => {
    const openOffer = ({ detail }) => refreshWorkflow().catch(() => {}).then(() => selectOffer(detail))
    window.addEventListener('gmac-offer-open', openOffer)
    return () => window.removeEventListener('gmac-offer-open', openOffer)
  }, [adminUser?.role])

  useEffect(() => { if (isDashboard && adminUser && waitingAsset()) navigateTo('Patrimônio') }, [isDashboard, adminUser?.id])

  function selectOrder(code) {
    forgetScroll('Ordem de serviço')
    if (activeNav !== 'Ordem de serviço') setOrderOrigin(activeNav)
    setSelectedOrderCode(code)
    navigateTo('Ordem de serviço')
  }

  // A reopened OS is back in progress: it goes to the panel of services in progress, highlighted for a few seconds.
  function orderReopened(code) {
    // The panel opens on all the OS, so the highlighted one is in view, whatever the filter or search kept from before.
    forgetScroll('Serviços em andamento')
    saveListState('services-panel', 'filter', 'all')
    saveListState('services-panel', 'search', '')
    setOpenTabs((current) => { const next = current.filter((tab) => tab !== 'Ordem de serviço'); return next.includes('Serviços em andamento') ? next : [...next, 'Serviços em andamento'] })
    setActiveNav('Serviços em andamento')
    setSelectedOrderCode(null)
    setReopenedCode(code)
  }
  useEffect(() => {
    if (!reopenedCode) return undefined
    const timer = window.setTimeout(() => setReopenedCode(null), 8000)
    return () => window.clearTimeout(timer)
  }, [reopenedCode])

  // Leaves the OS screen and returns to the screen it was opened from.
  function closeOrder() {
    const origin = orderOrigin || 'Serviços em andamento'
    setOpenTabs((current) => { const next = current.filter((tab) => tab !== 'Ordem de serviço'); return next.includes(origin) ? next : [...next, origin] })
    setActiveNav(origin)
    setSelectedOrderCode(null)
  }

  function navigateTo(label, requestTarget = null) {
    if (adminUser?.role === 'staff' && (isFinancialPage(label) || !pageAllowed(label, 'staff'))) return
    // Opened on something (a filter of the Início, the request of an OS): the screen starts from it, not from the old scroll.
    if (requestTarget) forgetScroll(label)
    if (requestTarget?.panelFilter) saveListState('services-panel', 'search', '')
    setMaterialRequestTarget(label === 'Pedidos' ? requestTarget : null)
    setPanelFilter(label === 'Serviços em andamento' ? requestTarget?.panelFilter || null : null)
    if (label === 'Contas a Pagar') setPayableFilters(null)
    setActiveNav(label)
    setOpenTabs((current) => current.includes(label) ? current : [...current, label])
  }

  function openPayables(filters) {
    forgetScroll('Contas a Pagar')
    navigateTo('Contas a Pagar')
    setPayableFilters(filters)
  }

  function closeTab(label) {
    if (openTabs.length <= 1) return
    const index = openTabs.indexOf(label)
    const nextTabs = openTabs.filter((tab) => tab !== label)
    forgetScroll(label)
    setOpenTabs(nextTabs)
    if (activeNav === label) setActiveNav(nextTabs[Math.max(0, Math.min(index, nextTabs.length - 1))])
  }

  function closeAllTabs() {
    openTabs.forEach(forgetScroll)
    setOpenTabs(['Dashboard'])
    setActiveNav('Dashboard')
    setSelectedOfferId(null)
    setSelectedOrderCode(null)
  }

  function reorderTabs(sourceTab, targetTab) {
    setOpenTabs((current) => {
      const sourceIndex = current.indexOf(sourceTab)
      const targetIndex = current.indexOf(targetTab)
      if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return current
      const nextTabs = [...current]
      nextTabs.splice(sourceIndex, 1)
      nextTabs.splice(targetIndex, 0, sourceTab)
      return nextTabs
    })
  }

  function formatLogin(value) {
    return value.replace(/\D/g, '').slice(0, 11)
  }

  function enterAdmin(user, token) {
    window.sessionStorage.removeItem('gmac-admin-workspace')
    clearListStates()
    setRestoringSession(false)
    if (token) window.sessionStorage.setItem('gmac-admin-token', token)
    else window.sessionStorage.removeItem('gmac-admin-token')
    setAdminUser(user || null)
    setActiveNav('Dashboard')
    setOpenTabs(['Dashboard'])
    setSelectedOfferId(null)
    setSelectedOrderCode(null)
    setPassword('')
    setIsDashboard(true)
  }

  function logoutAdmin() {
    apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {})
    window.sessionStorage.removeItem('gmac-admin-token')
    window.sessionStorage.removeItem('gmac-admin-workspace')
    clearListStates()
    setRestoringSession(false)
    setIsDashboard(false)
    setAdminUser(null)
    setPassword('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setMessage('')
    setMessageError(false)
    setLoading(true)

    try {
      if (loginMode === 'operator') {
        const data = await apiRequest('/api/auth/operator-login', jsonOptions('POST', { username: operatorUsername, password }))
        window.sessionStorage.setItem('gmac-operator-token', data.token)
        setOperatorToken(data.token)
        setPassword('')
        return
      }
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cpf, password }),
      })
      const data = await readBody(response)
      if (!response.ok) {
        // After the 3rd wrong password, the server sends how many tries are left (2 or 1): warn in red.
        if (typeof data.attemptsRemaining === 'number' && data.attemptsRemaining > 0 && data.attemptsRemaining <= 2) {
          throw new Error(`${data.message || 'CPF ou senha inválidos.'} ${data.attemptsRemaining} ${data.attemptsRemaining === 1 ? 'tentativa restante' : 'tentativas restantes'} antes do bloqueio temporário.`)
        }
        throw new Error(data.message || 'Não foi possível entrar.')
      }
      if (data.user && (isBirthday(data.user.birthDate) || birthdayPreview())) setBirthday({ name: firstName(data.user.name), user: data.user, token: data.token })
      else enterAdmin(data.user, data.token)
    } catch (error) {
      if (loginMode === 'admin' && error.message === 'O banco de dados ainda não está configurado.') {
        enterAdmin(null)
      } else {
        setMessageError(true)
        setMessage(error.message)
      }
    } finally {
      setLoading(false)
    }
  }

  if (operatorToken) return <OperatorDashboard token={operatorToken} onLogout={() => { window.sessionStorage.removeItem('gmac-operator-token'); window.sessionStorage.removeItem(operatorEmployeeKey); setOperatorToken(null) }} />
  if (restoringSession) return <main className="session-restore"><img src="/images/gmac-logo-transparent.png" alt="GMAC Metalúrgica" />{restoreError ? <><p role="alert">{restoreError}</p><div><button type="button" className="admin-tool-button admin-tool-button--primary" onClick={() => setRestoreAttempt((value) => value + 1)}>Tentar novamente</button><button type="button" className="admin-tool-button" onClick={logoutAdmin}>Sair</button></div></> : <p role="status">Restaurando sessão...</p>}</main>
  // The birthday screen stays in the same place of both returns, so it keeps fading out over the portal that opens behind it.
  const birthdayScreen = birthday && <BirthdayGreeting name={birthday.name} onContinue={() => enterAdmin(birthday.user, birthday.token)} onClosed={() => setBirthday(null)} />
  if (isDashboard) return <><ThemeContext.Provider value={appearance}><AdminIdentityContext.Provider value={adminUser}><WorkspaceTabsContext.Provider value={closeAllTabs}><Dashboard user={adminUser} onUpdateUser={setAdminUser} collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed((current) => !current)} activeNav={activeNav} onNavigate={navigateTo} onCloseTab={closeTab} onReorderTabs={reorderTabs} tabs={openTabs} onLogout={logoutAdmin} offers={offers} orders={orders} selectedOfferId={selectedOfferId} selectedOrderCode={selectedOrderCode} onRefresh={refreshWorkflow} onSelectOffer={selectOffer} onViewOffer={viewOffer} onCloseOffer={closeOffer} offerView={offerView} onSelectOrder={selectOrder} onCloseOrder={closeOrder} onOrderReopened={orderReopened} reopenedCode={reopenedCode} onOpenPayables={openPayables} payableFilters={payableFilters} workflowError={workflowError} workflowLoading={workflowLoading} materialRequestTarget={materialRequestTarget} onRequestLocated={setMaterialRequestTarget} panelFilter={panelFilter} />{adminUser && <NotesButton key={adminUser.id} activeNav={activeNav} onNavigate={navigateTo} offers={offers} orders={orders} onSelectOrder={selectOrder} onSelectOffer={selectOffer} />}</WorkspaceTabsContext.Provider></AdminIdentityContext.Provider></ThemeContext.Provider>{birthdayScreen}</>

  // Commemorative looks (Christmas, New Year, Carnival...; dates in loginThemes/calendar.js): decorations on top of
  // the same screen, the login itself is unchanged.
  return (<>
    <main className={`login-page${seasonClassName(season)}`}>
      <LoginBrandPanel season={season} />

      <section className="access-panel">
        <SeasonBackdrop season={season} />
        <div className="login-card">
          <SeasonCardDecor season={season} />
          <div className="login-card__heading">
            <h1>Entrar no sistema</h1>
            <p>{testLoginEnabled == null ? 'Verificando configuração de acesso...' : testLoginEnabled ? 'Ambiente de teste: acesso sem senha.' : loginMode === 'admin' ? 'Informe seu CPF e senha para acessar.' : 'Use a conta compartilhada dos operadores.'}</p>
          </div>

          <div className="login-role-switch"><button className={loginMode === 'admin' ? 'active' : ''} type="button" onClick={() => { setLoginMode('admin'); setMessage(''); setPassword('') }}>Administrativo</button><button className={loginMode === 'operator' ? 'active' : ''} type="button" onClick={() => { setLoginMode('operator'); setRecovering(false); setMessage(''); setPassword('') }}>Operador</button></div>

          <div className="heading-rule" />

          {recovering ? <PasswordRecovery initialCpf={cpf} onCancel={() => { setRecovering(false); setMessage('') }} onDone={(text) => { setRecovering(false); setPassword(''); setMessageError(false); setMessage(text) }} /> : <>
          <form onSubmit={handleSubmit} noValidate={testLoginEnabled !== false}>
            <label className="field-label" htmlFor={loginMode === 'admin' ? 'cpf' : 'operator-username'}>{loginMode === 'admin' ? 'CPF' : 'Usuário compartilhado'}</label>
            <div className="input-wrap">
              <UserIcon />
              {loginMode === 'admin' ? <input
                id="cpf"
                name="cpf"
                inputMode="numeric"
                autoComplete="username"
                placeholder="00000000000"
                value={cpf}
                onChange={(event) => setCpf(formatLogin(event.target.value))}
                pattern="[0-9]{11}"
                minLength={11}
                required={testLoginEnabled === false}
              /> : <input id="operator-username" name="operator-username" inputMode="numeric" autoComplete="username" value={operatorUsername} onChange={(event) => setOperatorUsername(formatLogin(event.target.value))} placeholder="00000000000" pattern="[0-9]{11}" minLength={11} required={testLoginEnabled === false} />}
            </div>

            <label className="field-label password-label" htmlFor="password">Senha</label>
            <div className="input-wrap">
              <LockIcon />
              <input
                id="password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Digite sua senha"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required={testLoginEnabled === false}
              />
              <button
                className="visibility-button"
                type="button"
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                onClick={() => setShowPassword((current) => !current)}
              >
                <EyeIcon crossed={!showPassword} />
              </button>
            </div>

            <button className="submit-button" type="submit" disabled={loading}>
              {loading ? 'Entrando...' : 'Entrar'}
            </button>
          </form>

          {loginMode === 'admin' && <button className="forgot-link" type="button" onClick={() => { setMessage(''); setRecovering(true) }}>Esqueci minha senha</button>}
          {message && <p className={`form-message${messageError ? ' form-message--error' : ''}`} role={messageError ? 'alert' : 'status'}>{message}</p>}
          </>}
        </div>
        <VexoSignature season={season} />
        <SeasonFooter season={season} />
      </section>
    </main>
    {birthdayScreen}
  </>)
}

// Errors of this browser go to the system logs (Desenvolvedor), on every screen.
installClientLog()
// Each request says the version of the portal open here; a refused session goes back to the login.
installApiSession()

// The new version notice covers every screen: login, administrative portal and the operator's tablet.
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ScreenErrorBoundary><App /></ScreenErrorBoundary>
    <NewVersionPrompt />
  </StrictMode>,
)
