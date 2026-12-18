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
    <div className="flex-1 flex flex-col h-full bg-[#F4F5FA] overflow-y-auto">
      {/* Top Banner / Header */}
      <div className="bg-white border-b border-[#D9DDEC] px-4 sm:px-6 py-4 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-4 max-w-7xl mx-auto">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded bg-[#ECEDF7] text-[#2F3B69] flex items-center justify-center shrink-0">
                <ReceiptText className="w-4 h-4" aria-hidden="true" />
              </div>
              <h1 className="text-lg font-bold text-[#1B2340]">Budget Recommendations</h1>
            </div>
            <p className="text-xs text-[#5E698E]">
              Research, develop, and track budget recommendations for upcoming financial years and record management/Council decisions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Financial Year Selector */}
            <div className="flex items-center gap-1.5 bg-[#F8F9FC] border border-[#D9DDEC] rounded px-3 py-1.5">
              <Calendar className="w-3.5 h-3.5 text-[#5E698E]" aria-hidden="true" />
              <label htmlFor="fy-selector" className="text-xs font-semibold text-[#1B2340]">
                Financial Year:
              </label>
              <select
                id="fy-selector"
                value={selectedFinancialYear}
                onChange={(e) => setSelectedFinancialYear(e.target.value)}
                className="bg-transparent text-xs font-bold text-[#2F3B69] focus:outline-none cursor-pointer"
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
              className="h-9 px-3.5 rounded bg-[#2F3B69] hover:bg-[#232D54] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shadow-xs"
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
                ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                : notice.tone === 'info'
                ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#15803D]'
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
          <div className="bg-white border border-[#D9DDEC] rounded-md p-4 shadow-xs space-y-1">
            <div className="text-[11px] font-bold text-[#5E698E] uppercase tracking-wider">
              Total Recommended (FY {selectedFinancialYear})
            </div>
            <div className="text-xl font-bold text-[#1B2340] font-mono">
              {budgetRecommendationsService.formatAud(summary.totalRecommended)}
            </div>
            <div className="text-[11px] text-[#7B84A6]">
              {summary.countAll} item{summary.countAll === 1 ? '' : 's'} registered
            </div>
          </div>

          <div className="bg-white border border-[#A7F3D0] rounded-md p-4 shadow-xs space-y-1 bg-gradient-to-br from-white to-[#F0FDF4]">
            <div className="text-[11px] font-bold text-[#15803D] uppercase tracking-wider flex items-center gap-1">
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Total Accepted</span>
            </div>
            <div className="text-xl font-bold text-[#15803D] font-mono">
              {budgetRecommendationsService.formatAud(summary.totalAccepted)}
            </div>
            <div className="text-[11px] text-[#4B5563]">
              {summary.countAccepted} accepted recommendation{summary.countAccepted === 1 ? '' : 's'}
            </div>
          </div>

          <div className="bg-white border border-[#FECACA] rounded-md p-4 shadow-xs space-y-1 bg-gradient-to-br from-white to-[#FEF2F2]">
            <div className="text-[11px] font-bold text-[#B91C1C] uppercase tracking-wider flex items-center gap-1">
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Total Rejected</span>
            </div>
            <div className="text-xl font-bold text-[#B91C1C] font-mono">
              {budgetRecommendationsService.formatAud(summary.totalRejected)}
            </div>
            <div className="text-[11px] text-[#4B5563]">
              {summary.countRejected} rejected recommendation{summary.countRejected === 1 ? '' : 's'}
            </div>
          </div>

          <div className="bg-white border border-[#FDE68A] rounded-md p-4 shadow-xs space-y-1 bg-gradient-to-br from-white to-[#FFFBEB]">
            <div className="text-[11px] font-bold text-[#B45309] uppercase tracking-wider flex items-center gap-1">
              <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Total Pending</span>
            </div>
            <div className="text-xl font-bold text-[#B45309] font-mono">
              {budgetRecommendationsService.formatAud(summary.totalPending)}
            </div>
            <div className="text-[11px] text-[#4B5563]">
              {summary.countPending} pending review
            </div>
          </div>
        </div>

        {/* Toolbar & Filter Bar */}
        <div className="bg-white border border-[#D9DDEC] rounded-md p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            {/* Status Filter Tabs */}
            <div className="inline-flex items-center p-0.5 rounded bg-[#ECEDF7] border border-[#D9DDEC]">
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
                        ? 'bg-white text-[#1B2340] shadow-xs'
                        : 'text-[#434E72] hover:text-[#1B2340]'
                    }`}
                  >
                    <span>{tab}</span>
                    <span className="font-mono text-[10px] text-[#5E698E]">({count})</span>
                  </button>
                );
              })}
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#5E698E] absolute left-2.5 top-2.5" aria-hidden="true" />
              <input
                type="text"
                placeholder="Search budget items..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-8 w-56 sm:w-64 pl-8 pr-3 text-xs bg-[#F8F9FC] border border-[#D9DDEC] rounded text-[#1B2340] placeholder:text-[#7B84A6] focus:outline-none focus:border-[#2F3B69]"
              />
            </div>
          </div>

          {/* Export & Report Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              className="h-8 px-3 rounded border border-[#D9DDEC] bg-white hover:bg-[#F8F9FC] text-[#1B2340] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              title="Export complete register for selected FY to Excel (CSV)"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
              <span>Export to Excel</span>
            </button>
            <button
              type="button"
              onClick={handleExportPdfRegister}
              className="h-8 px-3 rounded border border-[#D9DDEC] bg-white hover:bg-[#F8F9FC] text-[#1B2340] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              title="Print / export professional PDF register"
            >
              <FileText className="w-3.5 h-3.5 text-[#0284C7]" aria-hidden="true" />
              <span>Export PDF Register</span>
            </button>
            <button
              type="button"
              onClick={handleGenerateCouncilReport}
              className="h-8 px-3.5 rounded bg-[#2F3B69] hover:bg-[#232D54] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shadow-xs"
              title="Generate professional management report for Council"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#FDE68A]" aria-hidden="true" />
              <span>Generate Council Report</span>
            </button>
          </div>
        </div>

        {/* Recommendations Table / List */}
        <div className="bg-white border border-[#D9DDEC] rounded-md shadow-xs overflow-hidden">
          <div className="px-4 py-3 bg-[#F8F9FC] border-b border-[#D9DDEC] flex items-center justify-between">
            <h2 className="text-xs font-bold text-[#1B2340] uppercase tracking-wider">
              Budget Recommendations Register — FY {selectedFinancialYear} ({filteredRecommendations.length} items shown)
            </h2>
          </div>

          {filteredRecommendations.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <div className="w-12 h-12 rounded-full bg-[#ECEDF7] text-[#2F3B69] mx-auto flex items-center justify-center">
                <ReceiptText className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-[#1B2340]">No recommendations found</h3>
                <p className="text-xs text-[#5E698E] max-w-md mx-auto">
                  No budget recommendations match your current filter for FY {selectedFinancialYear}. Click <strong>Add Recommendation</strong> to create a new item.
                </p>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-[#E5E8F3]">
              {filteredRecommendations.map((item) => {
                const isExpanded = Boolean(expandedIds[item.id]);
                return (
                  <div key={item.id} className="p-4 hover:bg-[#FAFAFC] transition-colors space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-[#1B2340]">{item.title}</h3>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${
                              item.status === 'Accepted'
                                ? 'bg-[#ECFDF5] text-[#15803D] border border-[#A7F3D0]'
                                : item.status === 'Rejected'
                                ? 'bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]'
                                : 'bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A]'
                            }`}
                          >
                            {item.status}
                          </span>
                          <span className="font-mono text-xs font-bold text-[#2F3B69] bg-[#ECEDF7] px-2 py-0.5 rounded">
                            {budgetRecommendationsService.formatAud(item.recommendedAmount)}
                          </span>
                        </div>
                        {item.supplierName && (
                          <div className="text-xs text-[#5E698E] flex items-center gap-1.5">
                            <Building2 className="w-3.5 h-3.5 text-[#7B84A6] shrink-0" aria-hidden="true" />
                            <span>
                              <strong>Supplier:</strong> {item.supplierName}
                              {item.supplierDetails ? ` (${item.supplierDetails})` : ''}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Quick Status / Edit Actions */}
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="inline-flex items-center rounded border border-[#D9DDEC] bg-white p-0.5 text-xs">
                          <button
                            type="button"
                            onClick={() => handleQuickStatusChange(item.id, 'Pending')}
                            className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${
                              item.status === 'Pending' ? 'bg-[#FEF3C7] text-[#B45309]' : 'text-[#5E698E] hover:text-[#1B2340]'
                            }`}
                          >
                            Pending
                          </button>
                          <button
                            type="button"
                            onClick={() => handleQuickStatusChange(item.id, 'Accepted')}
                            className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${
                              item.status === 'Accepted' ? 'bg-[#ECFDF5] text-[#15803D]' : 'text-[#5E698E] hover:text-[#1B2340]'
                            }`}
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            onClick={() => handleQuickStatusChange(item.id, 'Rejected')}
                            className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors ${
                              item.status === 'Rejected' ? 'bg-[#FEF2F2] text-[#B91C1C]' : 'text-[#5E698E] hover:text-[#1B2340]'
                            }`}
                          >
                            Reject
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleOpenEditModal(item)}
                          className="h-7 px-2.5 rounded border border-[#D9DDEC] bg-white hover:bg-[#F8F9FC] text-xs font-semibold text-[#1B2340]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(item.id)}
                          className="h-7 w-7 rounded border border-[#D9DDEC] bg-white hover:bg-[#FEF2F2] text-[#5E698E] hover:text-[#B91C1C] inline-flex items-center justify-center"
                          title="Delete recommendation"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {/* Description excerpt / full view */}
                    <div className="text-xs text-[#303B5E] leading-relaxed">
                      {isExpanded ? (
                        <div className="space-y-2">
                          <p className="whitespace-pre-wrap">{item.description}</p>
                          {item.status !== 'Pending' && (
                            <div className="p-3 bg-[#F8F9FC] border border-[#D9DDEC] rounded text-xs space-y-1">
                              <div className="font-bold text-[#1B2340] flex items-center gap-1.5">
                                <UserCheck className="w-3.5 h-3.5 text-[#2F3B69]" aria-hidden="true" />
                                <span>
                                  Decision recorded by {item.decisionBy || 'Management'} on{' '}
                                  {budgetRecommendationsService.formatAustralianDate(item.decisionDate)}
                                </span>
                              </div>
                              <p className="text-[#434E72] whitespace-pre-wrap">
                                <strong>Reason / Comments:</strong> {item.decisionReason || '—'}
                              </p>
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="line-clamp-2">{item.description}</p>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-[#5E698E] pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                        }
                        className="font-semibold text-[#2F3B69] hover:underline inline-flex items-center gap-1"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#1B2340]/40 backdrop-blur-xs">
          <div className="bg-white border border-[#D9DDEC] rounded-lg shadow-xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-[#F8F9FC] border-b border-[#D9DDEC] flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#1B2340]">
                {editingId ? 'Edit Budget Recommendation' : 'Add New Budget Recommendation'}
              </h2>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="w-7 h-7 rounded border border-[#D9DDEC] bg-white text-[#5E698E] hover:text-[#1B2340] inline-flex items-center justify-center"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveRecommendation} className="p-5 overflow-y-auto space-y-4 flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B2340]">
                    Financial Year <span className="text-[#B91C1C]">*</span>
                  </label>
                  <select
                    value={fyDraft}
                    onChange={(e) => setFyDraft(e.target.value)}
                    className="w-full h-9 px-3 text-xs font-semibold text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded"
                  >
                    {FINANCIAL_YEARS.map((fy) => (
                      <option key={fy} value={fy}>
                        FY {fy}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B2340]">
                    Recommended Amount ($AUD) <span className="text-[#B91C1C]">*</span>
                  </label>
                  <input
                    type="number"
                    step="100"
                    min="0"
                    required
                    value={amountDraft}
                    onChange={(e) => setAmountDraft(e.target.value)}
                    placeholder="e.g. 25000"
                    className="w-full h-9 px-3 text-xs font-mono font-bold text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded focus:outline-none focus:border-[#2F3B69]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#1B2340]">
                  Item Title <span className="text-[#B91C1C]">*</span>
                </label>
                <input
                  type="text"
                  maxLength={180}
                  required
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  placeholder="e.g. Solar Array & Inverter Expansion"
                  className="w-full h-9 px-3 text-xs font-semibold text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded focus:outline-none focus:border-[#2F3B69]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#1B2340]">
                  Description / Research Notes
                </label>
                <textarea
                  rows={4}
                  value={descDraft}
                  onChange={(e) => setDescDraft(e.target.value)}
                  placeholder="Enter proposal details, reasons for recommendation, quotes, pricing, alternatives considered, and supporting research..."
                  className="w-full p-3 text-xs text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded focus:outline-none focus:border-[#2F3B69] leading-relaxed resize-y"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B2340]">
                    Supplier Name (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={supplierNameDraft}
                    onChange={(e) => setSupplierNameDraft(e.target.value)}
                    placeholder="e.g. CleanEnergy Tasmania Pty Ltd"
                    className="w-full h-9 px-3 text-xs text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded focus:outline-none focus:border-[#2F3B69]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B2340]">
                    Supplier Contact / Details (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={140}
                    value={supplierDetailsDraft}
                    onChange={(e) => setSupplierDetailsDraft(e.target.value)}
                    placeholder="e.g. Phone / Email / Contact person"
                    className="w-full h-9 px-3 text-xs text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded focus:outline-none focus:border-[#2F3B69]"
                  />
                </div>
              </div>

              {/* Status & Decision Details */}
              <div className="border-t border-[#D9DDEC] pt-4 space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#1B2340]">Decision Status</label>
                  <div className="grid grid-cols-3 gap-2">
                    {(['Pending', 'Accepted', 'Rejected'] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setStatusDraft(s)}
                        className={`h-9 px-3 rounded text-xs font-semibold border transition-colors ${
                          statusDraft === s
                            ? s === 'Accepted'
                              ? 'bg-[#15803D] border-[#15803D] text-white'
                              : s === 'Rejected'
                              ? 'bg-[#B91C1C] border-[#B91C1C] text-white'
                              : 'bg-[#2F3B69] border-[#2F3B69] text-white'
                            : 'bg-white border-[#D9DDEC] text-[#434E72] hover:bg-[#F8F9FC]'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                {statusDraft !== 'Pending' && (
                  <div className="space-y-3 p-3.5 bg-[#F8F9FC] border border-[#D9DDEC] rounded-md">
                    <div className="text-xs font-bold text-[#1B2340]">
                      Decision Details ({statusDraft})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-[#5E698E]">
                          Decision By (Name / Committee)
                        </label>
                        <input
                          type="text"
                          value={decisionByDraft}
                          onChange={(e) => setDecisionByDraft(e.target.value)}
                          placeholder="e.g. Management Committee"
                          className="w-full h-8 px-2.5 text-xs bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-[#5E698E]">
                          Decision Date
                        </label>
                        <input
                          type="date"
                          value={decisionDateDraft}
                          onChange={(e) => setDecisionDateDraft(e.target.value)}
                          className="w-full h-8 px-2.5 text-xs bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-[#5E698E]">
                        Decision Reason / Comments
                      </label>
                      <textarea
                        rows={2}
                        value={decisionReasonDraft}
                        onChange={(e) => setDecisionReasonDraft(e.target.value)}
                        placeholder="Enter reasons for acceptance or rejection..."
                        className="w-full p-2.5 text-xs bg-white border border-[#D9DDEC] rounded text-[#1B2340] leading-snug"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-[#D9DDEC] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="h-9 px-4 rounded border border-[#D9DDEC] bg-white text-[#434E72] text-xs font-semibold hover:bg-[#F8F9FC]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-9 px-5 rounded bg-[#2F3B69] hover:bg-[#232D54] text-white text-xs font-semibold shadow-xs"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#1B2340]/40 backdrop-blur-xs">
          <div className="bg-white border border-[#D9DDEC] rounded-lg shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="w-12 h-12 rounded-full bg-[#FEF2F2] text-[#B91C1C] mx-auto flex items-center justify-center">
              <Trash2 className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="text-center space-y-1">
              <h2 className="text-base font-bold text-[#1B2340]">Confirm Permanent Deletion</h2>
              <p className="text-xs text-[#5E698E] leading-relaxed">
                Are you sure you want to delete this budget recommendation? This action cannot be undone.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmId(null)}
                className="h-9 px-4 rounded border border-[#D9DDEC] bg-white text-[#434E72] text-xs font-semibold hover:bg-[#F8F9FC]"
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
