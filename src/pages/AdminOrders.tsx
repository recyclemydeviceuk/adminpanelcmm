import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Search, Filter, Download, Eye, Trash2,
  Package, ChevronDown, X, RefreshCw, Loader2,
  Building2,
} from 'lucide-react';
import AdminLayout from '../AdminLayout';
import { useAdmin } from '../AdminContext';
import { orderApi } from '../api/orders';
import type { Order, UtilityItem } from '../types';
import StatusSelector, { cleanStatusValue, statusLabel, statusColor } from '../components/StatusSelector';

function StatusBadge({ value, statuses, fallbackColor }: { value: string; statuses: UtilityItem[]; fallbackColor: string }) {
  return (
    <span className={`text-xs font-semibold px-2 py-1 rounded-full whitespace-nowrap ${statusColor(value, statuses, fallbackColor)}`}>
      {statusLabel(value, statuses)}
    </span>
  );
}

export default function AdminOrders() {
  const {
    orders, deleteOrder, updateOrder, fetchOrders, loadingOrders, orderStatuses, paymentStatuses, networks,
    ordersTotal, ordersHasMore, loadingMoreOrders, loadMoreOrders, ordersError,
  } = useAdmin();
  const [searchParams] = useSearchParams();

  // What the admin types; `search` follows it after a short pause so the
  // server isn't queried on every keystroke.
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(searchParams.get('status') || '');
  const [sourceFilter, setSourceFilter] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('');
  const [gradeFilter, setGradeFilter] = useState('');
  const [networkFilter, setNetworkFilter] = useState('');
  const [postageFilter, setPostageFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [selectedOrders, setSelectedOrders] = useState<Set<string>>(new Set());
  const [showBulkActions, setShowBulkActions] = useState(false);
  // Per-status counts for the CURRENT filters (everything except status), so
  // the quick-filter buttons always match what the list shows when clicked.
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});
  const [statusCountsTotal, setStatusCountsTotal] = useState<number | null>(null);
  const countsRequestRef = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Every filter runs on the server, and orders arrive one page at a time
  // (more load as you scroll). Loading the whole list at once crashed the
  // backend and the page showed "No orders found".
  const serverFilters = useMemo(() => ({
    status: statusFilter || undefined,
    search: search || undefined,
    source: sourceFilter || undefined,
    paymentStatus: paymentFilter || undefined,
    grade: gradeFilter || undefined,
    network: networkFilter || undefined,
    postageMethod: postageFilter || undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  }), [statusFilter, search, sourceFilter, paymentFilter, gradeFilter, networkFilter, postageFilter, dateFrom, dateTo]);

  useEffect(() => {
    fetchOrders({ page: 1, ...serverFilters });
    setSelectedOrders(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverFilters]);

  const countFilters = useMemo(() => ({
    search: search || undefined,
    source: sourceFilter || undefined,
    paymentStatus: paymentFilter || undefined,
    grade: gradeFilter || undefined,
    network: networkFilter || undefined,
    postageMethod: postageFilter || undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  }), [search, sourceFilter, paymentFilter, gradeFilter, networkFilter, postageFilter, dateFrom, dateTo]);

  const fetchStatusCounts = useCallback(async () => {
    const requestId = ++countsRequestRef.current;
    try {
      const res: any = await orderApi.getStatusCounts(countFilters);
      if (requestId !== countsRequestRef.current) return;
      const data = res?.data || res;
      setStatusCounts(data?.counts || {});
      setStatusCountsTotal(typeof data?.total === 'number' ? data.total : null);
    } catch (err) {
      if (requestId !== countsRequestRef.current) return;
      console.error('Failed to load status counts:', err);
    }
  }, [countFilters]);
  useEffect(() => { fetchStatusCounts(); }, [fetchStatusCounts]);

  // Same normalisation the server uses for the status filter and the counts.
  const normStatus = (raw: string) => {
    let s = String(raw || '');
    if (s.includes('.')) s = s.split('.').slice(1).join('.');
    return s.trim().toUpperCase().replace(/\s+/g, '_');
  };
  const countForStatus = (val: string) => statusCounts[normStatus(val)] ?? 0;
  const knownStatusKeys = new Set(orderStatuses.map(s => normStatus(s.value || s.name)));
  // Statuses present in the data but missing from the status list still get a
  // button, so the buttons always add up to "All".
  const unlistedStatuses = Object.keys(statusCounts).filter(k => k && !knownStatusKeys.has(k));

  // After a status change or delete: refresh the counts, and the list too when
  // a status filter is active (the row may no longer belong in it).
  const refreshAfterChange = useCallback(() => {
    fetchStatusCounts();
    if (statusFilter) fetchOrders({ page: 1, ...serverFilters });
  }, [fetchStatusCounts, fetchOrders, statusFilter, serverFilters]);

  // Load the next page when the marker under the table scrolls into view.
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || !ordersHasMore || loadingOrders) return;
    const observer = new IntersectionObserver(
      entries => { if (entries[0]?.isIntersecting) loadMoreOrders(); },
      { rootMargin: '400px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ordersHasMore, loadingOrders, loadMoreOrders, orders.length]);

  const handleDelete = async (id: string) => {
    setDeleteError(null);
    setDeletingId(id);
    try {
      await deleteOrder(id);
      setConfirmDelete(null);
      fetchStatusCounts();
    } catch (err: any) {
      const detail = err?.response?.data?.detail;
      const message =
        (typeof detail === 'string' && detail) ||
        detail?.message ||
        detail?.error ||
        err?.response?.data?.message ||
        err?.message ||
        'Failed to delete the order. Please refresh and try again.';
      setDeleteError(message);
    } finally {
      setDeletingId(null);
    }
  };

  // Server-side export: the backend applies the same filters as the list and
  // returns a CSV with every field (contact, address, bank details, counter
  // offer, tracking) — not just the visible columns.
  const exportCSV = async () => {
    setExporting(true);
    setExportError(null);
    try {
      // serverFilters already carries status + search.
      const blob = await orderApi.exportOrders({ ...serverFilters });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `orders_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Export failed:', err);
      setExportError('Export failed. Please check your connection and try again.');
    } finally {
      setExporting(false);
    }
  };

  const clearFilters = () => {
    setStatusFilter(''); setSearchInput(''); setSearch(''); setSourceFilter(''); setPaymentFilter('');
    setGradeFilter(''); setNetworkFilter(''); setPostageFilter('');
    setDateFrom(''); setDateTo('');
  };
  const hasFilters = Boolean(
    statusFilter || searchInput || sourceFilter || paymentFilter || gradeFilter ||
    networkFilter || postageFilter || dateFrom || dateTo
  );

  const toggleOrder = (id: string) => {
    const newSet = new Set(selectedOrders);
    if (newSet.has(id)) newSet.delete(id); else newSet.add(id);
    setSelectedOrders(newSet);
  };

  const toggleAll = () => {
    const visibleIds = orders.map(o => o.id);
    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every(id => selectedOrders.has(id));
    if (allVisibleSelected) {
      const next = new Set(selectedOrders);
      visibleIds.forEach(id => next.delete(id));
      setSelectedOrders(next);
    } else {
      const next = new Set(selectedOrders);
      visibleIds.forEach(id => next.add(id));
      setSelectedOrders(next);
    }
  };

  const bulkUpdateStatus = async (statusValue: string) => {
    await Promise.all(Array.from(selectedOrders).map(id => updateOrder(id, { status: statusValue as any })));
    refreshAfterChange();
    setSelectedOrders(new Set());
    setShowBulkActions(false);
  };

  return (
    <AdminLayout title="Orders" subtitle="Manage all incoming orders from website and API">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="Search orders..."
              className="pl-9 pr-4 py-2 text-sm border border-gray-300 rounded-xl bg-white text-gray-900 placeholder-gray-400 focus:outline-none focus:border-red-500 focus:ring-2 focus:ring-red-500/20 w-52"
            />
          </div>

          <button
            onClick={() => setShowFilters(v => !v)}
            className={`flex items-center gap-1.5 px-3 py-2 text-sm border rounded-xl transition-all ${showFilters ? 'border-red-500 text-red-600 bg-red-50' : 'border-gray-300 text-gray-700 bg-white hover:bg-gray-50'}`}
          >
            <Filter className="w-4 h-4" />
            Filters
            {hasFilters && <span className="w-2 h-2 bg-red-500 rounded-full" />}
          </button>

          {hasFilters && (
            <button onClick={clearFilters} className="flex items-center gap-1 text-xs text-red-500 hover:text-red-700">
              <X className="w-3.5 h-3.5" /> Clear
            </button>
          )}

          <span className="text-sm text-gray-500">
            {loadingOrders ? 'Loading…' : `${ordersTotal.toLocaleString()} orders`}
            {!loadingOrders && orders.length < ordersTotal && ` · showing ${orders.length.toLocaleString()}`}
          </span>
          {selectedOrders.size > 0 && (
            <span className="text-sm font-semibold text-red-400">{selectedOrders.size} selected</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {selectedOrders.size > 0 && (
            <button
              onClick={() => setShowBulkActions(v => !v)}
              className="flex items-center gap-1.5 px-4 py-2 text-sm bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-semibold transition-all shadow-sm"
            >
              <ChevronDown className="w-4 h-4" /> Bulk Actions
            </button>
          )}
          <button
            onClick={() => {
              fetchOrders({ page: 1, ...serverFilters });
              fetchStatusCounts();
            }}
            disabled={loadingOrders}
            className="flex items-center gap-1.5 px-3 py-2 text-sm border border-gray-300 rounded-xl bg-white hover:bg-gray-50 text-gray-700 transition-all disabled:opacity-50"
          >
            {loadingOrders ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            Refresh
          </button>
          <button
            onClick={exportCSV}
            disabled={exporting}
            className="flex items-center gap-1.5 px-3 py-2 text-sm border border-gray-300 rounded-xl bg-white hover:bg-gray-50 text-gray-700 transition-all disabled:opacity-50"
          >
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Export CSV
          </button>
        </div>
      </div>

      {showBulkActions && selectedOrders.size > 0 && (
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 mb-4">
          <p className="text-xs font-bold text-amber-400 mb-3 uppercase tracking-wider">Bulk Update {selectedOrders.size} Order{selectedOrders.size > 1 ? 's' : ''}</p>
          <div className="flex flex-wrap gap-2">
            <div>
              <p className="text-xs text-gray-400 mb-2 font-semibold">Update Order Status</p>
              <div className="flex flex-wrap gap-1.5">
                {orderStatuses.filter(s => s.isActive).map(s => (
                  <button
                    key={s.id}
                    onClick={() => bulkUpdateStatus(s.value || s.name)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all hover:opacity-80 ${s.color || 'bg-gray-100 text-gray-700'}`}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {exportError && (
        <div className="mb-4 p-3 rounded-xl border border-red-200 bg-red-50 text-sm text-red-700 flex items-center justify-between">
          <span>{exportError}</span>
          <button onClick={() => setExportError(null)} className="text-red-500 hover:text-red-700"><X className="w-4 h-4" /></button>
        </div>
      )}

      {showFilters && (
        <div className="bg-white border border-gray-200 rounded-xl p-4 mb-4 flex flex-wrap gap-3 shadow-sm items-end">
          <SelectFilter label="Status" value={statusFilter} onChange={v => setStatusFilter(v)}>
            <option value="">All Statuses</option>
            {orderStatuses.map(s => <option key={s.id} value={s.value || s.name}>{s.name}</option>)}
          </SelectFilter>
          <SelectFilter label="Payment" value={paymentFilter} onChange={v => setPaymentFilter(v)}>
            <option value="">All Payments</option>
            {paymentStatuses.map(s => <option key={s.id} value={s.value || s.name}>{s.name}</option>)}
          </SelectFilter>
          <SelectFilter label="Source" value={sourceFilter} onChange={v => setSourceFilter(v)}>
            <option value="">All Sources</option>
            <option value="WEBSITE">Website</option>
            <option value="API">API (Partner)</option>
          </SelectFilter>
          <SelectFilter label="Grade" value={gradeFilter} onChange={v => setGradeFilter(v)}>
            <option value="">All Grades</option>
            <option value="NEW">New / Mint</option>
            <option value="GOOD">Good</option>
            <option value="BROKEN">Broken / Faulty</option>
          </SelectFilter>
          <SelectFilter label="Network" value={networkFilter} onChange={v => setNetworkFilter(v)}>
            <option value="">All Networks</option>
            {networks.map(n => <option key={n.id} value={n.name}>{n.name}</option>)}
          </SelectFilter>
          <SelectFilter label="Postage" value={postageFilter} onChange={v => setPostageFilter(v)}>
            <option value="">All Postage</option>
            <option value="label">Label (customer prints)</option>
            <option value="postbag">Postbag</option>
          </SelectFilter>
          <DateFilter label="Date From" value={dateFrom} onChange={setDateFrom} />
          <DateFilter label="Date To" value={dateTo} onChange={setDateTo} />
        </div>
      )}

      <div className="flex gap-2 flex-wrap mb-4 overflow-x-auto pb-1">
        <QuickFilter active={!statusFilter} label="All" count={statusCountsTotal ?? ordersTotal} onClick={() => setStatusFilter('')} />
        {orderStatuses.map(s => {
          const val = s.value || s.name;
          const active = !!statusFilter && normStatus(statusFilter) === normStatus(val);
          const cnt = countForStatus(val);
          if (!cnt && !active) return null;
          return <QuickFilter key={s.id} active={active} label={s.name} count={cnt} onClick={() => setStatusFilter(val)} color={s.color} />;
        })}
        {unlistedStatuses.map(k => (
          <QuickFilter
            key={k}
            active={!!statusFilter && normStatus(statusFilter) === k}
            label={statusLabel(k, orderStatuses)}
            count={statusCounts[k]}
            onClick={() => setStatusFilter(k)}
          />
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-sm">
        {loadingOrders ? (
          <div className="py-16 text-center">
            <Loader2 className="w-10 h-10 mx-auto text-red-500 animate-spin mb-3" />
            <p className="text-gray-500 font-medium">Loading orders...</p>
          </div>
        ) : ordersError && orders.length === 0 ? (
          <div className="py-16 text-center">
            <Package className="w-12 h-12 mx-auto text-gray-400 mb-3" />
            <p className="text-gray-700 font-medium">{ordersError}</p>
            <button
              onClick={() => fetchOrders({ page: 1, ...serverFilters })}
              className="mt-3 inline-flex items-center gap-1.5 px-3 py-2 text-sm border border-gray-300 rounded-xl bg-white hover:bg-gray-50 text-gray-700"
            >
              <RefreshCw className="w-4 h-4" /> Try again
            </button>
          </div>
        ) : orders.length === 0 ? (
          <div className="py-16 text-center">
            <Package className="w-12 h-12 mx-auto text-gray-400 mb-3" />
            <p className="text-gray-500 font-medium">No orders found</p>
            <p className="text-sm text-gray-600 mt-1">Try adjusting your filters</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[900px]">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="text-left px-4 py-3 w-10">
                    <input
                      type="checkbox"
                      checked={orders.length > 0 && orders.every(o => selectedOrders.has(o.id))}
                      onChange={toggleAll}
                      className="w-4 h-4 rounded border-gray-300 bg-white text-red-600 focus:ring-red-500 cursor-pointer"
                    />
                  </th>
                  {['Order Number', 'Customer', 'Device', 'Grade', '£ Offered', 'Source', 'Status', 'Payment', 'Date', 'Actions'].map(h => (
                    <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {orders.map(o => (
                  <tr key={o.id} className={`hover:bg-gray-50 transition-colors ${selectedOrders.has(o.id) ? 'bg-red-50' : ''}`}>
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={selectedOrders.has(o.id)}
                        onChange={() => toggleOrder(o.id)}
                        className="w-4 h-4 rounded border-gray-300 bg-white text-red-600 focus:ring-red-500 cursor-pointer"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <Link to={`/admin-cashmymobile/orders/${o.id}`} className="font-semibold text-red-600 hover:text-red-700">#{o.orderNumber}</Link>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-gray-900">{o.customerName}</p>
                      <p className="text-xs text-gray-600">{o.customerPhone}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-gray-900">{o.deviceName}</p>
                      <p className="text-xs text-gray-600">{o.storage} · {o.network}</p>
                    </td>
                    <td className="px-4 py-3"><GradeBadge grade={o.deviceGrade} /></td>
                    <td className="px-4 py-3">
                      <OfferedPriceCell order={o} />
                    </td>
                    <td className="px-4 py-3">
                      <span className={`text-xs font-semibold px-2 py-1 rounded-full ${o.source === 'API' ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'}`}>
                        {o.source}
                      </span>
                      {o.partnerName && (
                        <div className="flex items-center gap-1 mt-1">
                          <Building2 className="w-3 h-3 text-blue-500" />
                          <span className="text-[10px] text-blue-600 font-semibold">{o.partnerName}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusSelector
                        value={o.status}
                        statuses={orderStatuses}
                        size="sm"
                        fallbackColor="bg-gray-100 text-gray-700"
                        onSelect={async (newStatus) => { await updateOrder(o.id, { status: newStatus as any }); refreshAfterChange(); }}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge value={o.paymentStatus} statuses={paymentStatuses} fallbackColor="bg-amber-100 text-amber-700" />
                    </td>
                    <td className="px-4 py-3 text-gray-600 whitespace-nowrap text-xs">
                      {new Date(o.createdAt).toLocaleDateString('en-GB')}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1">
                        <Link to={`/admin-cashmymobile/orders/${o.id}`} className="p-1.5 rounded-lg text-gray-500 hover:text-blue-600 hover:bg-blue-50 transition-all" title="View details">
                          <Eye className="w-4 h-4" />
                        </Link>
                        <button
                          onClick={() => { setDeleteError(null); setConfirmDelete(o.id); }}
                          className="p-1.5 rounded-lg text-gray-500 hover:text-red-600 hover:bg-red-50 transition-all"
                          title="Delete order"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {!loadingOrders && orders.length > 0 && (
        <div ref={loadMoreRef} className="mt-4 py-4 text-center text-sm text-gray-500">
          {loadingMoreOrders ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading more orders…
            </span>
          ) : ordersHasMore ? (
            <button
              onClick={() => loadMoreOrders()}
              className="px-3 py-2 border border-gray-300 rounded-xl bg-white hover:bg-gray-50 text-gray-700"
            >
              Load more orders
            </button>
          ) : ordersError ? (
            <span className="text-red-600">{ordersError}</span>
          ) : (
            <span>All {ordersTotal.toLocaleString()} orders loaded</span>
          )}
        </div>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 px-4">
          <div className="bg-white border border-gray-200 rounded-2xl p-6 max-w-sm w-full shadow-xl">
            <div className="w-12 h-12 bg-red-500/20 rounded-full flex items-center justify-center mx-auto mb-4">
              <Trash2 className="w-6 h-6 text-red-400" />
            </div>
            <h3 className="font-bold text-gray-900 text-center mb-1">Delete Order?</h3>
            <p className="text-sm text-gray-600 text-center mb-5">This action cannot be undone.</p>
            {deleteError && (
              <div className="mb-4 p-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-700">
                {deleteError}
              </div>
            )}
            <div className="flex gap-3">
              <button
                onClick={() => { setConfirmDelete(null); setDeleteError(null); }}
                disabled={deletingId === confirmDelete}
                className="flex-1 py-2.5 rounded-xl border border-gray-300 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDelete(confirmDelete)}
                disabled={deletingId === confirmDelete}
                className="flex-1 py-2.5 rounded-xl bg-red-600 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {deletingId === confirmDelete ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

    </AdminLayout>
  );
}

function DateFilter({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">{label}</label>
      <input
        type="date"
        value={value}
        onChange={e => onChange(e.target.value)}
        className="px-3 py-2 text-sm border border-gray-300 rounded-lg bg-white text-gray-900 focus:outline-none focus:border-red-500"
      />
    </div>
  );
}

function SelectFilter({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs font-semibold text-gray-500 uppercase tracking-wider">{label}</label>
      <div className="relative">
        <select value={value} onChange={e => onChange(e.target.value)} className="appearance-none pl-3 pr-8 py-2 text-sm border border-gray-300 rounded-lg bg-white text-gray-900 focus:outline-none focus:border-red-500">
          {children}
        </select>
        <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none" />
      </div>
    </div>
  );
}

function QuickFilter({ active, label, count, onClick, color }: { active: boolean; label: string; count: number; onClick: () => void; color?: string }) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all border ${active ? 'border-red-500 bg-red-50 text-red-600' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}
    >
      {label}
      <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${active ? 'bg-red-100 text-red-600' : 'bg-gray-100 text-gray-600'}`}>{count}</span>
    </button>
  );
}

function GradeBadge({ grade }: { grade: string }) {
  const map: Record<string, string> = { NEW: 'bg-emerald-100 text-emerald-700', GOOD: 'bg-blue-100 text-blue-700', BROKEN: 'bg-red-100 text-red-700' };
  return <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${map[grade] || 'bg-gray-100 text-gray-600'}`}>{grade}</span>;
}

/** Show the offered price plus, when a counter offer exists, the revised
 * amount + customer response. This is what made the admins blind to
 * revisions on the main page before. */
function OfferedPriceCell({ order }: { order: Order }) {
  const co = order.counterOffer;
  const revised =
    (co?.revisedPrice ?? null) !== null ? co?.revisedPrice : order.finalPrice;
  const hasRevision =
    revised !== undefined && revised !== null && Number(revised) !== Number(order.offeredPrice);

  if (!hasRevision) {
    return <span className="font-semibold text-gray-900">£{order.offeredPrice}</span>;
  }

  const statusMap: Record<string, { label: string; cls: string }> = {
    PENDING:  { label: 'Awaiting customer', cls: 'bg-amber-100 text-amber-700' },
    ACCEPTED: { label: 'Accepted',          cls: 'bg-emerald-100 text-emerald-700' },
    DECLINED: { label: 'Declined',          cls: 'bg-red-100 text-red-700' },
  };
  const tag = co?.status ? statusMap[co.status] : undefined;

  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-baseline gap-1.5">
        <span className="font-semibold text-orange-600">£{revised}</span>
        <span className="text-[10px] text-gray-500 line-through">£{order.offeredPrice}</span>
      </div>
      {tag ? (
        <span className={`inline-block self-start text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${tag.cls}`}>
          {tag.label}
        </span>
      ) : (
        <span className="text-[10px] text-gray-500 font-medium">Revised</span>
      )}
    </div>
  );
}
