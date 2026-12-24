import React, { useState, useMemo } from 'react';
import {
  AlertCircle,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Plus,
  ReceiptText,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { useSecurityContext } from '../context/SecurityContextProvider';
import {
  budgetRecommendationsService,
  FINANCIAL_YEARS,
  type BudgetRecommendation,
  type BudgetRecommendationStatus,
} from '../services/budgetRecommendationsService';

export const BudgetRecommendationsView: React.FC = () => {
  const { activeIdentity, activeProperty } = useSecurityContext();

  const [recommendations, setRecommendations] = useState<BudgetRecommendation[]>(() =>
    budgetRecommendationsService.loadRecommendations()
  );
  const [selectedFinancialYear, setSelectedFinancialYear] = useState<string>('2026/2027');
  const [statusFilter, setStatusFilter] = useState<'All' | BudgetRecommendationStatus>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Form drafts
  const [titleDraft, setTitleDraft] = useState<string>('');
  const [fyDraft, setFyDraft] = useState<string>('2026/2027');
  const [descDraft, setDescDraft] = useState<string>('');
  const [supplierNameDraft, setSupplierNameDraft] = useState<string>('');
  const [supplierDetailsDraft, setSupplierDetailsDraft] = useState<string>('');
  const [amountDraft, setAmountDraft] = useState<string>('10000');
  const [statusDraft, setStatusDraft] = useState<BudgetRecommendationStatus>('Pending');
  const [decisionReasonDraft, setDecisionReasonDraft] = useState<string>('');
  const [decisionByDraft, setDecisionByDraft] = useState<string>('');
  const [decisionDateDraft, setDecisionDateDraft] = useState<string>('');

  // Delete confirmation modal state
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // Expand row state for full research notes
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  // Notice banner
  const [notice, setNotice] = useState<{ tone: 'success' | 'info' | 'error'; text: string } | null>(
    null
  );

  const summary = useMemo(
    () => budgetRecommendationsService.calculateSummary(recommendations, selectedFinancialYear),
    [recommendations, selectedFinancialYear]
  );

  const filteredRecommendations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recommendations.filter((item) => {
      if (item.financialYear !== selectedFinancialYear) return false;
      if (statusFilter !== 'All' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.supplierName.toLowerCase().includes(q) ||
        item.decisionReason.toLowerCase().includes(q)
      );
    });
  }, [recommendations, selectedFinancialYear, statusFilter, searchQuery]);

  const handleOpenAddModal = () => {
    setEditingId(null);
    setTitleDraft('');
    setFyDraft(selectedFinancialYear);
    setDescDraft('');
    setSupplierNameDraft('');
    setSupplierDetailsDraft('');
    setAmountDraft('15000');
    setStatusDraft('Pending');
    setDecisionReasonDraft('');
    setDecisionByDraft(activeIdentity.name || 'Admin User');
    setDecisionDateDraft(new Date().toISOString().slice(0, 10));
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (item: BudgetRecommendation) => {
    setEditingId(item.id);
    setTitleDraft(item.title);
    setFyDraft(item.financialYear);
    setDescDraft(item.description);
    setSupplierNameDraft(item.supplierName);
    setSupplierDetailsDraft(item.supplierDetails);
    setAmountDraft(String(item.recommendedAmount));
    setStatusDraft(item.status);
    setDecisionReasonDraft(item.decisionReason);
    setDecisionByDraft(item.decisionBy || activeIdentity.name);
    setDecisionDateDraft(item.decisionDate || new Date().toISOString().slice(0, 10));
    setIsModalOpen(true);
  };

  const handleSaveRecommendation = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = titleDraft.trim();
    if (!cleanTitle) {
      setNotice({ tone: 'error', text: 'Item Title is required.' });
      return;
    }
    const numAmount = Number(amountDraft);
    if (isNaN(numAmount) || numAmount < 0) {
      setNotice({ tone: 'error', text: 'Please enter a valid numeric amount in AUD.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const updatedList = [...recommendations];

    if (editingId) {
      const idx = updatedList.findIndex((x) => x.id === editingId);
      if (idx >= 0) {
        updatedList[idx] = {
          ...updatedList[idx],
          financialYear: fyDraft,
          title: cleanTitle,
          description: descDraft.trim(),
          supplierName: supplierNameDraft.trim(),
          supplierDetails: supplierDetailsDraft.trim(),
          recommendedAmount: numAmount,
          status: statusDraft,
          decisionReason: statusDraft !== 'Pending' ? decisionReasonDraft.trim() : '',
          decisionBy: statusDraft !== 'Pending' ? decisionByDraft.trim() : '',
          decisionDate: statusDraft !== 'Pending' ? decisionDateDraft : '',
          updatedAt: nowIso,
        };
      }
    } else {
      const newItem: BudgetRecommendation = {
        id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        financialYear: fyDraft,
        title: cleanTitle,
        description: descDraft.trim(),
        supplierName: supplierNameDraft.trim(),
        supplierDetails: supplierDetailsDraft.trim(),
        recommendedAmount: numAmount,
        status: statusDraft,
        decisionReason: statusDraft !== 'Pending' ? decisionReasonDraft.trim() : '',
        decisionBy: statusDraft !== 'Pending' ? decisionByDraft.trim() : '',
        decisionDate: statusDraft !== 'Pending' ? decisionDateDraft : '',
        createdAt: nowIso,
        updatedAt: nowIso,
        createdByName: activeIdentity.name || 'Admin User',
      };
      updatedList.unshift(newItem);
    }

    setRecommendations(updatedList);
    budgetRecommendationsService.saveRecommendations(updatedList);
    setIsModalOpen(false);
    setSelectedFinancialYear(fyDraft);
    setNotice({
      tone: 'success',
      text: editingId ? 'Budget recommendation updated successfully.' : 'New budget recommendation saved.',
    });
  };

  const handleDeleteConfirmed = (id: string) => {
    const updated = recommendations.filter((r) => r.id !== id);
    setRecommendations(updated);
    budgetRecommendationsService.saveRecommendations(updated);
    setDeleteConfirmId(null);
    setNotice({ tone: 'info', text: 'Budget recommendation permanently deleted.' });
  };

  const handleQuickStatusChange = (id: string, nextStatus: BudgetRecommendationStatus) => {
    const updated = recommendations.map((item) => {
      if (item.id === id) {
        const todayIso = new Date().toISOString().slice(0, 10);
        return {
          ...item,
          status: nextStatus,
          decisionReason: nextStatus === 'Pending' ? '' : item.decisionReason || 'Management review decision.',
          decisionBy: nextStatus === 'Pending' ? '' : item.decisionBy || activeIdentity.name,
          decisionDate: nextStatus === 'Pending' ? '' : item.decisionDate || todayIso,
          updatedAt: new Date().toISOString(),
        };
      }
      return item;
    });
    setRecommendations(updated);
    budgetRecommendationsService.saveRecommendations(updated);
    setNotice({ tone: 'success', text: `Recommendation marked as ${nextStatus}.` });
  };

  const handleExportExcel = () => {
    const csv = budgetRecommendationsService.generateExcelCsv(recommendations, selectedFinancialYear);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `budget-recommendations-${selectedFinancialYear.replace('/', '-')}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setNotice({
      tone: 'success',
      text: `Exported Excel-compatible CSV register for FY ${selectedFinancialYear}.`,
    });
  };

  const handleExportPdfRegister = () => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      setNotice({ tone: 'error', text: 'Popup blocked. Please allow popups to export PDF.' });
      return;
    }

    const yearItems = recommendations.filter((i) => i.financialYear === selectedFinancialYear);
    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Budget Recommendations Register - FY ${selectedFinancialYear}</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #1B2340; padding: 32px; line-height: 1.5; }
          h1 { font-size: 20px; font-weight: 700; margin-bottom: 4px; color: #1B2340; }
          .subtitle { font-size: 13px; color: #5E698E; margin-bottom: 24px; }
          .summary-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 28px; }
          .summary-card { border: 1px solid #D9DDEC; background: #F8F9FC; border-radius: 6px; padding: 12px 16px; }
          .summary-card .label { font-size: 11px; font-weight: 600; color: #5E698E; text-transform: uppercase; }
          .summary-card .value { font-size: 18px; font-weight: 700; color: #1B2340; margin-top: 4px; }
          table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 12px; }
          th, td { border: 1px solid #D9DDEC; padding: 8px 10px; text-align: left; vertical-align: top; }
          th { background: #ECEDF7; font-weight: 600; color: #2F3B69; }
          .badge { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 600; }
          .badge-Accepted { background: #ECFDF5; color: #15803D; }
          .badge-Rejected { background: #FEF2F2; color: #B91C1C; }
          .badge-Pending { background: #FEF3C7; color: #B45309; }
          .footer { margin-top: 40px; font-size: 11px; color: #7B84A6; border-top: 1px solid #D9DDEC; padding-top: 12px; display: flex; justify-content: space-between; }
        </style>
      </head>
      <body>
        <h1>Bridport Seaside Caravan Park · Budget Recommendations Register</h1>
        <div class="subtitle">Financial Year: <strong>${selectedFinancialYear}</strong> &nbsp;|&nbsp; Generated: ${new Date().toLocaleDateString('en-AU', { day: '2-digit', month: 'short', year: 'numeric' })}</div>

        <div class="summary-grid">
          <div class="summary-card"><div class="label">Total Recommended</div><div class="value">${budgetRecommendationsService.formatAud(summary.totalRecommended)}</div></div>
          <div class="summary-card"><div class="label">Total Accepted</div><div class="value" style="color: #15803D;">${budgetRecommendationsService.formatAud(summary.totalAccepted)}</div></div>
          <div class="summary-card"><div class="label">Total Rejected</div><div class="value" style="color: #B91C1C;">${budgetRecommendationsService.formatAud(summary.totalRejected)}</div></div>
          <div class="summary-card"><div class="label">Total Pending</div><div class="value" style="color: #B45309;">${budgetRecommendationsService.formatAud(summary.totalPending)}</div></div>
        </div>

        <table>
          <thead>
            <tr>
              <th>Item Title &amp; Description</th>
              <th>Supplier</th>
              <th>Amount ($AUD)</th>
              <th>Status</th>
              <th>Decision Details</th>
            </tr>
          </thead>
          <tbody>
            ${
              yearItems.length === 0
                ? '<tr><td colspan="5" style="text-align: center; color: #7B84A6; padding: 24px;">No budget recommendations found for this financial year.</td></tr>'
                : yearItems
                    .map(
                      (item) => `
                <tr>
                  <td>
                    <strong>${item.title}</strong>
                    <div style="margin-top: 4px; color: #434E72; white-space: pre-wrap; font-size: 11px;">${item.description}</div>
                  </td>
                  <td>
                    ${item.supplierName ? `<strong>${item.supplierName}</strong><br/><span style="color:#5E698E; font-size:11px;">${item.supplierDetails}</span>` : '<span style="color:#7B84A6">—</span>'}
                  </td>
                  <td><strong>${budgetRecommendationsService.formatAud(item.recommendedAmount)}</strong></td>
                  <td><span class="badge badge-${item.status}">${item.status}</span></td>
                  <td>
                    ${
                      item.status !== 'Pending'
                        ? `<div><strong>By:</strong> ${item.decisionBy || '—'}</div>
                           <div><strong>Date:</strong> ${budgetRecommendationsService.formatAustralianDate(item.decisionDate)}</div>
                           <div style="margin-top:2px; color:#434E72; font-size:11px;"><strong>Reason:</strong> ${item.decisionReason || '—'}</div>`
                        : '<span style="color:#7B84A6">Awaiting decision</span>'
                    }
                  </td>
                </tr>
              `
                    )
                    .join('')
            }
          </tbody>
        </table>

        <div class="footer">
          <span>HBA Admin Hub · Management Register</span>
          <span>Property: ${activeProperty?.name ?? 'Bridport Seaside Caravan Park'}</span>
        </div>
      </body>
      </html>
    `;

    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
    }, 400);
    setNotice({ tone: 'success', text: 'Prepared PDF Register for printing / saving.' });
  };

  const handleGenerateCouncilReport = () => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      setNotice({ tone: 'error', text: 'Popup blocked. Please allow popups to generate Council Report.' });
      return;
    }

    const yearItems = recommendations.filter((i) => i.financialYear === selectedFinancialYear);
    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Council Report - Budget Recommendations FY ${selectedFinancialYear}</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #1B2340; padding: 40px; line-height: 1.6; max-width: 900px; margin: 0 auto; }
          .header { text-align: center; border-bottom: 2px solid #2F3B69; padding-bottom: 20px; margin-bottom: 30px; }
          .header h1 { font-size: 22px; font-weight: 700; color: #1B2340; margin: 0 0 6px 0; }
          .header h2 { font-size: 15px; font-weight: 600; color: #2F3B69; margin: 0 0 8px 0; }
          .header .meta { font-size: 12px; color: #5E698E; }
          .section-title { font-size: 15px; font-weight: 700; color: #2F3B69; border-bottom: 1px solid #D9DDEC; padding-bottom: 6px; margin: 24px 0 14px 0; text-transform: uppercase; letter-spacing: 0.5px; }
          .summary-box { background: #F8F9FC; border: 1px solid #D9DDEC; border-radius: 6px; padding: 16px 20px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin-bottom: 24px; text-align: center; }
          .summary-box .item .lbl { font-size: 11px; font-weight: 600; color: #5E698E; text-transform: uppercase; }
          .summary-box .item .val { font-size: 17px; font-weight: 700; color: #1B2340; margin-top: 4px; }
          .rec-card { border: 1px solid #D9DDEC; border-radius: 6px; padding: 16px; margin-bottom: 16px; background: #FFF; page-break-inside: avoid; }
          .rec-header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid #E5E8F3; padding-bottom: 8px; margin-bottom: 10px; }
          .rec-title { font-size: 14px; font-weight: 700; color: #1B2340; }
          .rec-amount { font-size: 14px; font-weight: 700; color: #2F3B69; font-family: monospace; }
          .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 600; margin-left: 8px; }
          .badge-Accepted { background: #ECFDF5; color: #15803D; }
          .badge-Rejected { background: #FEF2F2; color: #B91C1C; }
          .badge-Pending { background: #FEF3C7; color: #B45309; }
          .field-row { font-size: 12px; margin-bottom: 6px; }
          .field-row strong { color: #2F3B69; }
          .desc { font-size: 12px; color: #303B5E; margin: 8px 0; white-space: pre-wrap; line-height: 1.5; background: #F8F9FC; padding: 10px; border-radius: 4px; }
          .decision-box { margin-top: 10px; padding: 8px 12px; background: #F4F5FA; border-left: 3px solid #2F3B69; font-size: 11px; }
          .footer { margin-top: 50px; font-size: 11px; color: #7B84A6; border-top: 1px solid #D9DDEC; padding-top: 14px; display: flex; justify-content: space-between; }
        </style>
      </head>
      <body>
        <div class="header">
          <h1>BRIDPORT SEASIDE CARAVAN PARK MANAGEMENT</h1>
          <h2>BUDGET RECOMMENDATIONS REPORT — FINANCIAL YEAR ${selectedFinancialYear}</h2>
          <div class="meta">Prepared from the Budget Recommendations Register &nbsp;|&nbsp; Date Generated: ${new Date().toLocaleDateString('en-AU', { day: '2-digit', month: 'long', year: 'numeric' })}</div>
        </div>

        <div class="section-title">Financial Summary Overview</div>
        <div class="summary-box">
          <div class="item"><div class="lbl">Total Recommended</div><div class="val">${budgetRecommendationsService.formatAud(summary.totalRecommended)}</div></div>
          <div class="item"><div class="lbl">Total Accepted</div><div class="val" style="color: #15803D;">${budgetRecommendationsService.formatAud(summary.totalAccepted)}</div></div>
          <div class="item"><div class="lbl">Total Rejected</div><div class="val" style="color: #B91C1C;">${budgetRecommendationsService.formatAud(summary.totalRejected)}</div></div>
          <div class="item"><div class="lbl">Total Pending</div><div class="val" style="color: #B45309;">${budgetRecommendationsService.formatAud(summary.totalPending)}</div></div>
        </div>

        <div class="section-title">Itemized Budget Recommendations (${yearItems.length} Items)</div>
        ${
          yearItems.length === 0
            ? '<p style="text-align: center; color: #7B84A6; padding: 30px;">No budget recommendations recorded for this financial year.</p>'
            : yearItems
                .map(
                  (item, idx) => `
              <div class="rec-card">
                <div class="rec-header">
                  <div>
                    <span style="font-size:11px; font-weight:700; color:#5E698E; margin-right:6px;">#${idx + 1}</span>
                    <span class="rec-title">${item.title}</span>
                    <span class="badge badge-${item.status}">${item.status}</span>
                  </div>
                  <div class="rec-amount">${budgetRecommendationsService.formatAud(item.recommendedAmount)}</div>
                </div>

                <div class="field-row"><strong>Description &amp; Research Notes:</strong></div>
                <div class="desc">${item.description || 'No detailed research notes provided.'}</div>

                ${
                  item.supplierName
                    ? `<div class="field-row"><strong>Supplier:</strong> ${item.supplierName} ${item.supplierDetails ? `(${item.supplierDetails})` : ''}</div>`
                    : ''
                }

                ${
                  item.status !== 'Pending'
                    ? `<div class="decision-box">
                         <div><strong>Decision Status:</strong> ${item.status}</div>
                         <div><strong>Decision By:</strong> ${item.decisionBy || '—'} &nbsp;|&nbsp; <strong>Date:</strong> ${budgetRecommendationsService.formatAustralianDate(item.decisionDate)}</div>
                         <div style="margin-top:4px;"><strong>Decision Reason / Comments:</strong> ${item.decisionReason || '—'}</div>
                       </div>`
                    : `<div style="margin-top:8px; font-size:11px; color:#B45309; font-style:italic;">Status: Pending Council / Management Review</div>`
                }
              </div>
            `
                )
                .join('')
        }

        <div class="footer">
          <span>Bridport Seaside Caravan Park · Council Budget Submission</span>
          <span>Page 1 of 1</span>
        </div>
      </body>
      </html>
    `;

    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
    }, 400);
    setNotice({ tone: 'success', text: 'Generated professional Council Report PDF.' });
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-studio-canvas overflow-y-auto">
      {/* Top Banner / Header */}
      <div className="bg-studio-surface border-b border-studio-border px-4 sm:px-6 py-4 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-4 max-w-7xl mx-auto">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded bg-studio-accent-tint text-studio-accent-ink flex items-center justify-center shrink-0">
                <ReceiptText className="w-4 h-4" aria-hidden="true" />
              </div>
              <h1 className="text-lg font-bold text-studio-ink">Budget Recommendations</h1>
            </div>
            <p className="text-xs text-studio-ink-muted">
              Research, develop, and track budget recommendations for upcoming financial years and record management/Council decisions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Financial Year Selector */}
            <div className="flex items-center gap-1.5 bg-studio-muted/60 border border-studio-border rounded px-3 py-1.5">
              <Calendar className="w-3.5 h-3.5 text-studio-ink-muted" aria-hidden="true" />
              <label htmlFor="fy-selector" className="text-xs font-semibold text-studio-ink">
                Financial Year:
              </label>
              <select
                id="fy-selector"
                value={selectedFinancialYear}
                onChange={(e) => setSelectedFinancialYear(e.target.value)}
                className="bg-transparent text-xs font-bold text-studio-accent-ink focus:outline-none cursor-pointer"
              >
                {FINANCIAL_YEARS.map((fy) => (
                  <option key={fy} value={fy}>
                    FY {fy}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleOpenAddModal}
              className="h-9 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shadow-xs"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add Recommendation</span>
            </button>
          </div>
        </div>
      </div>

      <div className="p-4 sm:p-6 max-w-7xl mx-auto w-full space-y-6">
        {/* Notice Banner */}
        {notice && (
          <div
            role="status"
            className={`px-4 py-2.5 rounded-md border text-xs flex items-center justify-between gap-3 shadow-xs ${
              notice.tone === 'error'
                ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-400'
                : notice.tone === 'info'
                ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800/70 text-blue-700 dark:text-blue-400'
                : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400'
            }`}
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{notice.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="font-semibold hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Financial Summary Cards for Selected FY */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-studio-surface border border-studio-border rounded-md p-4 shadow-xs space-y-1">
            <div className="text-[11px] font-bold text-studio-ink-muted uppercase tracking-wider">
              Total Recommended (FY {selectedFinancialYear})
            </div>
            <div className="text-xl font-bold text-studio-ink font-mono">
              {budgetRecommendationsService.formatAud(summary.totalRecommended)}
            </div>
            <div className="text-[11px] text-studio-ink-muted">
              {summary.countAll} item{summary.countAll === 1 ? '' : 's'} registered
            </div>
          </div>

          <div className="bg-studio-surface border border-emerald-200 dark:border-emerald-800/70 rounded-md p-4 shadow-xs space-y-1 bg-gradient-to-br from-white to-emerald-50/40 dark:to-emerald-950/20">
            <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider flex items-center gap-1">
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Total Accepted</span>
            </div>
            <div className="text-xl font-bold text-emerald-700 dark:text-emerald-400 font-mono">
              {budgetRecommendationsService.formatAud(summary.totalAccepted)}
            </div>
            <div className="text-[11px] text-studio-ink-secondary">
              {summary.countAccepted} accepted recommendation{summary.countAccepted === 1 ? '' : 's'}
            </div>
          </div>

          <div className="bg-studio-surface border border-red-200 dark:border-red-800/70 rounded-md p-4 shadow-xs space-y-1 bg-gradient-to-br from-white to-red-50/40 dark:to-red-950/20">
            <div className="text-[11px] font-bold text-red-700 dark:text-red-400 uppercase tracking-wider flex items-center gap-1">
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Total Rejected</span>
            </div>
            <div className="text-xl font-bold text-red-700 dark:text-red-400 font-mono">
              {budgetRecommendationsService.formatAud(summary.totalRejected)}
            </div>
            <div className="text-[11px] text-studio-ink-secondary">
              {summary.countRejected} rejected recommendation{summary.countRejected === 1 ? '' : 's'}
            </div>
          </div>

          <div className="bg-studio-surface border border-amber-200 dark:border-amber-800/70 rounded-md p-4 shadow-xs space-y-1 bg-gradient-to-br from-white to-amber-50/40 dark:to-amber-950/20">
            <div className="text-[11px] font-bold text-amber-700 dark:text-amber-400 uppercase tracking-wider flex items-center gap-1">
              <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Total Pending</span>
            </div>
            <div className="text-xl font-bold text-amber-700 dark:text-amber-400 font-mono">
              {budgetRecommendationsService.formatAud(summary.totalPending)}
            </div>
            <div className="text-[11px] text-studio-ink-secondary">
              {summary.countPending} pending review
            </div>
          </div>
        </div>

        {/* Toolbar & Filter Bar */}
        <div className="bg-studio-surface border border-studio-border rounded-md p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            {/* Status Filter Tabs */}
            <div className="inline-flex items-center p-0.5 rounded bg-studio-accent-tint border border-studio-border">
              {(['All', 'Pending', 'Accepted', 'Rejected'] as const).map((tab) => {
                const isSelected = statusFilter === tab;
                const count =
                  tab === 'All'
                    ? summary.countAll
                    : tab === 'Accepted'
                    ? summary.countAccepted
                    : tab === 'Rejected'
                    ? summary.countRejected
                    : summary.countPending;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setStatusFilter(tab)}
                    className={`h-7 px-3 rounded text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-studio-surface text-studio-ink shadow-xs'
                        : 'text-studio-ink-secondary hover:text-studio-ink'
                    }`}
                  >
                    <span>{tab}</span>
                    <span className="font-mono text-[10px] text-studio-ink-muted">({count})</span>
                  </button>
                );
              })}
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-studio-ink-muted absolute left-2.5 top-2.5" aria-hidden="true" />
              <input
                type="text"
                placeholder="Search budget items..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-8 w-56 sm:w-64 pl-8 pr-3 text-xs bg-studio-muted/60 border border-studio-border rounded text-studio-ink placeholder:text-studio-ink-muted focus:outline-none focus:border-studio-accent"
              />
            </div>
          </div>

          {/* Export & Report Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              className="h-8 px-3 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              title="Export complete register for selected FY to Excel (CSV)"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
              <span>Export to Excel</span>
            </button>
            <button
              type="button"
              onClick={handleExportPdfRegister}
              className="h-8 px-3 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-studio-ink text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              title="Print / export professional PDF register"
            >
              <FileText className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>Export PDF Register</span>
            </button>
            <button
              type="button"
              onClick={handleGenerateCouncilReport}
              className="h-8 px-3.5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shadow-xs"
              title="Generate professional management report for Council"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#FDE68A]" aria-hidden="true" />
              <span>Generate Council Report</span>
            </button>
          </div>
        </div>

        {/* Recommendations Table / List */}
        <div className="bg-studio-surface border border-studio-border rounded-md shadow-xs overflow-hidden">
          <div className="px-4 py-3 bg-studio-muted/60 border-b border-studio-border flex items-center justify-between">
            <h2 className="text-xs font-bold text-studio-ink uppercase tracking-wider">
              Budget Recommendations Register — FY {selectedFinancialYear} ({filteredRecommendations.length} items shown)
            </h2>
          </div>

          {filteredRecommendations.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <div className="w-12 h-12 rounded-full bg-studio-accent-tint text-studio-accent-ink mx-auto flex items-center justify-center">
                <ReceiptText className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-studio-ink">No recommendations found</h3>
                <p className="text-xs text-studio-ink-muted max-w-md mx-auto">
                  No budget recommendations match your current filter for FY {selectedFinancialYear}. Click <strong>Add Recommendation</strong> to create a new item.
                </p>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-studio-border">
              {filteredRecommendations.map((item) => {
                const isExpanded = Boolean(expandedIds[item.id]);
                return (
                  <div key={item.id} className="p-4 hover:bg-studio-surface-hover transition-colors space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-studio-ink">{item.title}</h3>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${
                              item.status === 'Accepted'
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/70'
                                : item.status === 'Rejected'
                                ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-800/70'
                                : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800/70'
                            }`}
                          >
                            {item.status}
                          </span>
                          <span className="font-mono text-xs font-bold text-studio-accent-ink bg-studio-accent-tint px-2 py-0.5 rounded">
                            {budgetRecommendationsService.formatAud(item.recommendedAmount)}
                          </span>
                        </div>
                        {item.supplierName && (
                          <div className="text-xs text-studio-ink-muted flex items-center gap-1.5">
                            <Building2 className="w-3.5 h-3.5 text-studio-ink-muted shrink-0" aria-hidden="true" />
                            <span>
                              <strong>Supplier:</strong> {item.supplierName}
                              {item.supplierDetails ? ` (${item.supplierDetails})` : ''}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Quick Status / Edit Actions */}
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="inline-flex items-center rounded border border-studio-border bg-studio-surface p-0.5 text-xs">
                          <button
                            type="button"
                            onClick={() => handleQuickStatusChange(item.id, 'Pending')}
                            className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${
                              item.status === 'Pending' ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400' : 'text-studio-ink-muted hover:text-studio-ink'
                            }`}
                          >
                            Pending
                          </button>
                          <button
                            type="button"
                            onClick={() => handleQuickStatusChange(item.id, 'Accepted')}
                            className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${
                              item.status === 'Accepted' ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400' : 'text-studio-ink-muted hover:text-studio-ink'
                            }`}
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            onClick={() => handleQuickStatusChange(item.id, 'Rejected')}
                            className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${
                              item.status === 'Rejected' ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400' : 'text-studio-ink-muted hover:text-studio-ink'
                            }`}
                          >
                            Reject
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleOpenEditModal(item)}
                          className="h-7 px-2.5 rounded border border-studio-border bg-studio-surface hover:bg-studio-surface-hover text-xs font-semibold text-studio-ink"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(item.id)}
                          className="h-7 w-7 rounded border border-studio-border bg-studio-surface hover:bg-red-50 dark:hover:bg-red-950/50 text-studio-ink-muted hover:text-red-700 dark:hover:text-red-400 inline-flex items-center justify-center"
                          title="Delete recommendation"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {/* Description excerpt / full view */}
                    <div className="text-xs text-studio-ink-secondary leading-relaxed">
                      {isExpanded ? (
                        <div className="space-y-2">
                          <p className="whitespace-pre-wrap">{item.description}</p>
                          {item.status !== 'Pending' && (
                            <div className="p-3 bg-studio-muted/60 border border-studio-border rounded text-xs space-y-1">
                              <div className="font-bold text-studio-ink flex items-center gap-1.5">
                                <UserCheck className="w-3.5 h-3.5 text-studio-accent-ink" aria-hidden="true" />
                                <span>
                                  Decision recorded by {item.decisionBy || 'Management'} on{' '}
                                  {budgetRecommendationsService.formatAustralianDate(item.decisionDate)}
                                </span>
                              </div>
                              <p className="text-studio-ink-secondary whitespace-pre-wrap">
                                <strong>Reason / Comments:</strong> {item.decisionReason || '—'}
                              </p>
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="line-clamp-2">{item.description}</p>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-studio-ink-muted pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                        }
                        className="font-semibold text-studio-accent-ink hover:underline inline-flex items-center gap-1"
                      >
                        {isExpanded ? (
                          <>
                            <span>Show less</span>
                            <ChevronUp className="w-3 h-3" aria-hidden="true" />
                          </>
                        ) : (
                          <>
                            <span>Read full description &amp; decision notes</span>
                            <ChevronDown className="w-3 h-3" aria-hidden="true" />
                          </>
                        )}
                      </button>
                      <span>
                        Added by {item.createdByName} · {budgetRecommendationsService.formatAustralianDate(item.createdAt.slice(0, 10))}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Add / Edit Recommendation Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="bg-studio-surface border border-studio-border rounded-lg shadow-xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-studio-muted/60 border-b border-studio-border flex items-center justify-between">
              <h2 className="text-sm font-bold text-studio-ink">
                {editingId ? 'Edit Budget Recommendation' : 'Add New Budget Recommendation'}
              </h2>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="w-7 h-7 rounded border border-studio-border bg-studio-surface text-studio-ink-muted hover:text-studio-ink inline-flex items-center justify-center"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveRecommendation} className="p-5 overflow-y-auto space-y-4 flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-studio-ink">
                    Financial Year <span className="text-red-700 dark:text-red-400">*</span>
                  </label>
                  <select
                    value={fyDraft}
                    onChange={(e) => setFyDraft(e.target.value)}
                    className="w-full h-9 px-3 text-xs font-semibold text-studio-ink bg-studio-muted/60 border border-studio-border rounded"
                  >
                    {FINANCIAL_YEARS.map((fy) => (
                      <option key={fy} value={fy}>
                        FY {fy}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-studio-ink">
                    Recommended Amount ($AUD) <span className="text-red-700 dark:text-red-400">*</span>
                  </label>
                  <input
                    type="number"
                    step="100"
                    min="0"
                    required
                    value={amountDraft}
                    onChange={(e) => setAmountDraft(e.target.value)}
                    placeholder="e.g. 25000"
                    className="w-full h-9 px-3 text-xs font-mono font-bold text-studio-ink bg-studio-muted/60 border border-studio-border rounded focus:outline-none focus:border-studio-accent"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-studio-ink">
                  Item Title <span className="text-red-700 dark:text-red-400">*</span>
                </label>
                <input
                  type="text"
                  maxLength={180}
                  required
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  placeholder="e.g. Solar Array & Inverter Expansion"
                  className="w-full h-9 px-3 text-xs font-semibold text-studio-ink bg-studio-muted/60 border border-studio-border rounded focus:outline-none focus:border-studio-accent"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-studio-ink">
                  Description / Research Notes
                </label>
                <textarea
                  rows={4}
                  value={descDraft}
                  onChange={(e) => setDescDraft(e.target.value)}
                  placeholder="Enter proposal details, reasons for recommendation, quotes, pricing, alternatives considered, and supporting research..."
                  className="w-full p-3 text-xs text-studio-ink bg-studio-muted/60 border border-studio-border rounded focus:outline-none focus:border-studio-accent leading-relaxed resize-y"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-studio-ink">
                    Supplier Name (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={supplierNameDraft}
                    onChange={(e) => setSupplierNameDraft(e.target.value)}
                    placeholder="e.g. CleanEnergy Tasmania Pty Ltd"
                    className="w-full h-9 px-3 text-xs text-studio-ink bg-studio-muted/60 border border-studio-border rounded focus:outline-none focus:border-studio-accent"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-studio-ink">
                    Supplier Contact / Details (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={140}
                    value={supplierDetailsDraft}
                    onChange={(e) => setSupplierDetailsDraft(e.target.value)}
                    placeholder="e.g. Phone / Email / Contact person"
                    className="w-full h-9 px-3 text-xs text-studio-ink bg-studio-muted/60 border border-studio-border rounded focus:outline-none focus:border-studio-accent"
                  />
                </div>
              </div>

              {/* Status & Decision Details */}
              <div className="border-t border-studio-border pt-4 space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-studio-ink">Decision Status</label>
                  <div className="grid grid-cols-3 gap-2">
                    {(['Pending', 'Accepted', 'Rejected'] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setStatusDraft(s)}
                        className={`h-9 px-3 rounded text-xs font-semibold border transition-colors ${
                          statusDraft === s
                            ? s === 'Accepted'
                              ? 'bg-[#15803D] border-emerald-600 dark:border-emerald-500 text-white'
                              : s === 'Rejected'
                              ? 'bg-[#B91C1C] border-red-600 dark:border-red-500 text-white'
                              : 'bg-studio-accent border-studio-accent text-white'
                            : 'bg-studio-surface border-studio-border text-studio-ink-secondary hover:bg-studio-surface-hover'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                {statusDraft !== 'Pending' && (
                  <div className="space-y-3 p-3.5 bg-studio-muted/60 border border-studio-border rounded-md">
                    <div className="text-xs font-bold text-studio-ink">
                      Decision Details ({statusDraft})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-studio-ink-muted">
                          Decision By (Name / Committee)
                        </label>
                        <input
                          type="text"
                          value={decisionByDraft}
                          onChange={(e) => setDecisionByDraft(e.target.value)}
                          placeholder="e.g. Management Committee"
                          className="w-full h-8 px-2.5 text-xs bg-studio-surface border border-studio-border rounded text-studio-ink"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-studio-ink-muted">
                          Decision Date
                        </label>
                        <input
                          type="date"
                          value={decisionDateDraft}
                          onChange={(e) => setDecisionDateDraft(e.target.value)}
                          className="w-full h-8 px-2.5 text-xs bg-studio-surface border border-studio-border rounded text-studio-ink"
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-studio-ink-muted">
                        Decision Reason / Comments
                      </label>
                      <textarea
                        rows={2}
                        value={decisionReasonDraft}
                        onChange={(e) => setDecisionReasonDraft(e.target.value)}
                        placeholder="Enter reasons for acceptance or rejection..."
                        className="w-full p-2.5 text-xs bg-studio-surface border border-studio-border rounded text-studio-ink leading-snug"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-studio-border flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="h-9 px-4 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary text-xs font-semibold hover:bg-studio-surface-hover"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-9 px-5 rounded bg-studio-accent hover:bg-studio-accent-hover text-white text-xs font-semibold shadow-xs"
                >
                  {editingId ? 'Save Changes' : 'Save Recommendation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="bg-studio-surface border border-studio-border rounded-lg shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="w-12 h-12 rounded-full bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400 mx-auto flex items-center justify-center">
              <Trash2 className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="text-center space-y-1">
              <h2 className="text-base font-bold text-studio-ink">Confirm Permanent Deletion</h2>
              <p className="text-xs text-studio-ink-muted leading-relaxed">
                Are you sure you want to delete this budget recommendation? This action cannot be undone.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmId(null)}
                className="h-9 px-4 rounded border border-studio-border bg-studio-surface text-studio-ink-secondary text-xs font-semibold hover:bg-studio-surface-hover"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleDeleteConfirmed(deleteConfirmId)}
                className="h-9 px-4 rounded bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold shadow-xs"
              >
                Yes, Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
