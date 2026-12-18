export type BudgetRecommendationStatus = 'Pending' | 'Accepted' | 'Rejected';

export interface BudgetRecommendation {
  id: string;
  financialYear: string; // e.g. '2026/2027'
  title: string;
  description: string;
  supplierName: string;
  supplierDetails: string;
  recommendedAmount: number;
  status: BudgetRecommendationStatus;
  decisionReason: string;
  decisionBy: string;
  decisionDate: string; // YYYY-MM-DD
  createdAt: string;
  updatedAt: string;
  createdByName: string;
}

export interface BudgetFinancialSummary {
  totalRecommended: number;
  totalAccepted: number;
  totalRejected: number;
  totalPending: number;
  countAll: number;
  countAccepted: number;
  countRejected: number;
  countPending: number;
}

const STORAGE_KEY = 'bscp_budget_recommendations_v1';

export const FINANCIAL_YEARS = [
  '2026/2027',
  '2027/2028',
  '2028/2029',
  '2025/2026',
] as const;

const INITIAL_DEFAULT_RECOMMENDATIONS: BudgetRecommendation[] = [
  {
    id: 'rec-1',
    financialYear: '2026/2027',
    title: 'Solar Array & Inverter Expansion (Admin & Amenities Roof)',
    description: 'Proposal to install 30kW rooftop solar photovoltaic array and hybrid inverters on the main amenities block and reception roof. Research indicates annual electricity cost reduction of $12,500 with an estimated payback period of 4.2 years. Quotes obtained from CleanEnergy Tasmania and Southern Solar.',
    supplierName: 'CleanEnergy Tasmania Pty Ltd',
    supplierDetails: 'Contact: Marcus Vance (0412 345 678, quotes@cleanenergytas.example)',
    recommendedAmount: 48500,
    status: 'Accepted',
    decisionReason: 'Approved by management committee following strong ROI projection and carbon footprint reduction targets.',
    decisionBy: 'Park Manager / Admin',
    decisionDate: '2026-06-15',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    createdByName: 'Admin User',
  },
  {
    id: 'rec-2',
    financialYear: '2026/2027',
    title: 'Main Amenities Block Hot Water Plant Replacement',
    description: 'Replace aging gas hot water boilers with energy-efficient commercial heat pump water heaters. Current units are 12 years old and prone to high maintenance callouts during peak summer and Easter periods. Quotes include removal, disposal, and seismic compliance bracing.',
    supplierName: 'Tasmanian Plumbing & Gas Services',
    supplierDetails: 'Contact: Dave Henderson (03 6331 9900)',
    recommendedAmount: 24000,
    status: 'Pending',
    decisionReason: '',
    decisionBy: '',
    decisionDate: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    createdByName: 'Admin User',
  },
  {
    id: 'rec-3',
    financialYear: '2026/2027',
    title: 'Wi-Fi Mesh Network Backbone Upgrade (Sites 1–60)',
    description: 'Upgrade existing copper/wireless repeater network to enterprise-grade Wi-Fi 6 fiber-backed mesh access points. Guest feedback consistently highlights poor bandwidth in the lower camping and powered caravan precinct. Vendor site survey completed.',
    supplierName: 'Coastline IT & Telecommunications',
    supplierDetails: 'Contact: Sarah Jenkins (support@coastlineit.example)',
    recommendedAmount: 16500,
    status: 'Pending',
    decisionReason: '',
    decisionBy: '',
    decisionDate: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    createdByName: 'Admin User',
  },
  {
    id: 'rec-4',
    financialYear: '2026/2027',
    title: 'Premium En-Suite Cabin Deck Extension & Landscaping',
    description: 'Construct extended treated pine timber verandas and ramp access for Cabins 4, 5, and 6 to increase premium nightly rate appeal and accessibility compliance. Includes outdoor LED bollard lighting and privacy screening.',
    supplierName: 'Bridport Carpentry & Joinery',
    supplierDetails: 'Contact: Ben Miller (0400 111 222)',
    recommendedAmount: 32000,
    status: 'Rejected',
    decisionReason: 'Deferred to subsequent financial year due to capital allocation priorities for civil plumbing upgrades.',
    decisionBy: 'Operations Committee',
    decisionDate: '2026-07-02',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    createdByName: 'Admin User',
  },
  {
    id: 'rec-5',
    financialYear: '2027/2028',
    title: 'Perimeter Security CCTV & Automated Boom Gate Integration',
    description: 'Install ANPR (Automatic Number Plate Recognition) camera at the main entry boom gate integrated with NewBook reservation management for seamless after-hours guest arrivals and enhanced security.',
    supplierName: 'SecurePark Systems Australia',
    supplierDetails: 'Contact: Sales Team (1300 555 888)',
    recommendedAmount: 41000,
    status: 'Pending',
    decisionReason: '',
    decisionBy: '',
    decisionDate: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    createdByName: 'Admin User',
  },
];

export const budgetRecommendationsService = {
  loadRecommendations(): BudgetRecommendation[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(INITIAL_DEFAULT_RECOMMENDATIONS));
        return INITIAL_DEFAULT_RECOMMENDATIONS;
      }
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as BudgetRecommendation[];
      }
    } catch {
      // fallback
    }
    return INITIAL_DEFAULT_RECOMMENDATIONS;
  },

  saveRecommendations(items: BudgetRecommendation[]): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch (err) {
      console.error('Failed to save budget recommendations to localStorage:', err);
    }
  },

  calculateSummary(items: BudgetRecommendation[], financialYear: string): BudgetFinancialSummary {
    const yearItems = items.filter((item) => item.financialYear === financialYear);
    let totalRecommended = 0;
    let totalAccepted = 0;
    let totalRejected = 0;
    let totalPending = 0;
    let countAccepted = 0;
    let countRejected = 0;
    let countPending = 0;

    for (const item of yearItems) {
      const amt = Number(item.recommendedAmount) || 0;
      totalRecommended += amt;
      if (item.status === 'Accepted') {
        totalAccepted += amt;
        countAccepted++;
      } else if (item.status === 'Rejected') {
        totalRejected += amt;
        countRejected++;
      } else {
        totalPending += amt;
        countPending++;
      }
    }

    return {
      totalRecommended,
      totalAccepted,
      totalRejected,
      totalPending,
      countAll: yearItems.length,
      countAccepted,
      countRejected,
      countPending,
    };
  },

  formatAud(amount: number): string {
    return new Intl.NumberFormat('en-AU', {
      style: 'currency',
      currency: 'AUD',
      maximumFractionDigits: 2,
    }).format(amount);
  },

  formatAustralianDate(dateStr: string): string {
    if (!dateStr) return '—';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString('en-AU', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
    } catch {
      return dateStr;
    }
  },

  generateExcelCsv(items: BudgetRecommendation[], financialYear: string): string {
    const yearItems = items.filter((item) => item.financialYear === financialYear);
    const headers = [
      'Financial Year',
      'Item Title',
      'Description / Research Notes',
      'Supplier Name',
      'Supplier Details',
      'Recommended Amount ($AUD)',
      'Status',
      'Decision Reason / Comments',
      'Decision By',
      'Decision Date',
    ];

    const escapeCsv = (val: unknown) => {
      const s = String(val ?? '');
      if (s.includes(',') || s.includes('"') || s.includes('\n')) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };

    const rows = yearItems.map((item) => [
      escapeCsv(item.financialYear),
      escapeCsv(item.title),
      escapeCsv(item.description),
      escapeCsv(item.supplierName),
      escapeCsv(item.supplierDetails),
      Number(item.recommendedAmount) || 0,
      escapeCsv(item.status),
      escapeCsv(item.decisionReason),
      escapeCsv(item.decisionBy),
      escapeCsv(item.decisionDate),
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    return csvContent;
  },
};
