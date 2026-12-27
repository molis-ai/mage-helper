function overdue(row, now) {
  return row.status === 'waiting' && now - (row.sentAt || row.updated) > 86400000
}

function badge(rows, complete = true) {
  const now = Date.now()
  let count = 0
  for (const row of rows) {
    if (row.status === 'draft' || row.status === 'active' || overdue(row, now)) count++
    if (count > 99) break
  }
  const ignore = () => {}
  if (count && wx.setTabBarBadge) wx.setTabBarBadge({ index: 1, text: count > 99 ? '99+' : String(count) + (complete ? '' : '+'), fail: ignore })
  else if (complete && wx.removeTabBarBadge) wx.removeTabBarBadge({ index: 1, fail: ignore })
}
module.exports = { badge, overdue }
