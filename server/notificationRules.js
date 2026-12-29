export const notificationOptions = [
  ['materialRequests', 'Novos pedidos de material'],
  ['serviceCompleted', 'Serviços concluídos pelo operador'],
  ['lowStock', 'Estoque baixo de materiais'],
  ['planningNotices', 'Planejamento: OS que vai passar do prazo e feriado sem resposta'],
  ['serviceAdded', 'Novos serviços em andamento'],
  ['proposalSaved', 'Propostas salvas'],
  ['siteOffers', 'Ofertas recebidas pelo site'],
  ['openOffers', 'Ofertas em aberto para assumir'],
  ['rejectedOffers', 'Ofertas recusadas'],
  ['labelApproved', 'Etiquetas aprovadas'],
  ['supportTickets', 'Tickets de suporte'],
  ['cardExpiry', 'Cartão de crédito perto de expirar'],
  ['cardClosing', 'Fechamento da fatura do cartão'],
  ['cardDueSoon', 'Fatura do cartão 3 dias antes do vencimento'],
  ['cardDueToday', 'Fatura do cartão no dia do vencimento'],
]
// The notices of the credit cards (server/cardNotices.js), only for who sees Gestão Financeira.
export const cardNoticePreferences = { 'card-expiry': 'cardExpiry', 'card-closing': 'cardClosing', 'card-due-soon': 'cardDueSoon', 'card-due-today': 'cardDueToday' }
// Ofertas recusadas (2026-11-29) comes off: it is for whoever passes the refusals on to the clients, on by default for the
// CPFs of OPEN_OFFER_DEFAULT_CPFS (server/accounts.js). Etiquetas aprovadas (2026-12-29) too: the same person generates the
// PDF of the etiqueta and sends it.
export const notificationDefaults = { ...Object.fromEntries(notificationOptions.map(([key]) => [key, true])), rejectedOffers: false, labelApproved: false }
// Notices everybody gets whatever the preferences: a new version of the portal and an update scheduled, rescheduled,
// canceled or 5 minutes away (Desenvolvedor › Programar atualização).
export const alwaysShownNotices = new Set(['release', 'system-update'])
// "Notificações do sistema por e-mail" (2026-11-24): whether the account receives the e-mails the system sends by itself
// (today, those of the support tickets). On unless the person turns it off. Password recovery is not a notification and
// is always sent; e-mails someone writes (a proposal to a client) are not affected.
export const emailNotificationsLabel = 'Notificações do sistema por e-mail'
export const emailNotificationsOff = 'Notificações por e-mail desativadas nas configurações da conta.'
export const notificationPreference = { ...cardNoticePreferences, 'material-request': 'materialRequests', 'service-completed': 'serviceCompleted', 'low-stock': 'lowStock', 'planning-deadline': 'planningNotices', 'planning-holiday': 'planningNotices', 'service-added': 'serviceAdded', 'proposal-saved': 'proposalSaved', 'site-offer': 'siteOffers', 'open-offer': 'openOffers', 'offer-rejected': 'rejectedOffers', 'offer-unrejected': 'rejectedOffers', 'offer-rejection-updated': 'rejectedOffers', 'label-approved': 'labelApproved', 'ticket-opened': 'supportTickets', 'ticket-status': 'supportTickets', 'ticket-comment': 'supportTickets', 'note-invite': 'notesNotifications', 'note-answer': 'notesNotifications', 'note-change': 'notesNotifications', 'note-done': 'notesNotifications', 'note-removed': 'notesNotifications', 'note-reminder': 'notesNotifications', 'note-due': 'notesNotifications', 'proposal-deadline-first': 'proposalDeadlineFirst', 'proposal-deadline-second': 'proposalDeadlineSecond', 'proposal-deadline-due': 'proposalDeadlineDueDay' }
// Anotações e Tarefas (Configurações): the round button in the corner of the screens, its notices (bell and e-mail) and
// the notice of a task near its day (how many days before). Kept with the notification preferences of the account.
export const notesPreferenceDefaults = { notesButton: true, notesNotifications: true, notesDueReminder: true, notesDueDays: 1 }
// Sound played when a new notification arrives; each account picks one or turns them off ('off').
// The sounds themselves are synthesized in the browser (src/notificationSounds.js).
export const notificationSounds = [
  ['sino', 'Sino'],
  ['gota', 'Gota'],
  ['dois-tons', 'Dois tons'],
  ['acorde', 'Acorde'],
  ['bolha', 'Bolha'],
  ['xilofone', 'Xilofone'],
  ['metal', 'Toque metálico'],
  ['alerta', 'Alerta'],
  ['morgan', 'Morgan'],
  ['coleta', 'Coleta'],
]
export const notificationSoundDefault = 'sino'
export const validNotificationSound = (value) => value === 'off' || notificationSounds.some(([key]) => key === value)
