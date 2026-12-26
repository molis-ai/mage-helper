// 以气泡底色的连通区域定位消息。窗口宽度、头像和对侧消息都可能被裁掉。
function tone(r, g, b) {
  if (g > 103 && g > r + 30 && g > b + 19) return 1
  if (Math.max(r,g,b) - Math.min(r,g,b) > 14) return 0
  return g > 246 ? 2 : g >= 37 && g < 83 ? 3 : 0
}

// 返回箭头旁的未读数与深色气泡同色。在裁剪打包前使用原图位置和轮廓，
// 不根据数字内容过滤，保留消息中的数字和单独截出的普通气泡。
function navigationBadge(data, w, box) {
  const { left, right, top, bottom, dark, role } = box
  const h = bottom - top
  if (role !== 'peer' || left > 2.2*h || top > 4.5*h ||
      right-left < .65*h || right-left > 2.65*h) return false

  const mid = Math.floor((top+bottom)/2)
  // 取五条扫描线，检查左侧是否存在形如「<」的浅色或深色笔画。
  function stroke(dy) {
    const y = mid + Math.round(h*dy)
    let first = -1, last = -1
    for (let x=Math.max(0,left-Math.round(1.1*h)); x<left-.18*h; x++) {
      const v = data[(y*w+x)*4+1]
      if (dark ? v>130 : v<110) {
        if (first<0) first=x
        last=x
      }
    }
    return first<0 || last-first>h*.2 ? null : (first+last)/2
  }
  const xs = [-.24,-.12,0,.12,.24].map(stroke)
  if (xs.every(x=>x!==null) && Math.abs(xs[0]-xs[4]) < .1*h &&
      xs[0]-xs[1]>.04*h && xs[1]-xs[2]>.04*h &&
      xs[4]-xs[3]>.04*h && xs[3]-xs[2]>.04*h) return true

  // 横向裁掉箭头时，顶部胶囊四个角留空。普通消息气泡的圆角更小。
  if (left > .55*h || right >= w || top===0) return false
  const inset = Math.max(1,Math.round(.065*h))
  const outside = (x,y) => {
    const i = (y*w+x)*4
    return tone(data[i],data[i+1],data[i+2]) !== (dark ? 3 : 2)
  }
  return [top+inset,bottom-1-inset].every(y=>
    outside(left+inset,y) && outside(right-1-inset,y))
}

function bubbles({data, width: w, height: h}) {
  // 一圈零值哨兵，避免左右两端相连。每个候选像素至多入队一次。
  const stride = w + 2
  const mask = new Uint8Array(stride * (h + 2))
  const queue = new Uint32Array(w * h)
  for (let y=0; y<h; y++) {
    let p = (y+1)*stride+1
    for (let x=0, i=4*y*w; x<w; x++, i+=4) {
      mask[p++] = tone(data[i], data[i+1], data[i+2])
    }
  }
  const boxes = []
  for (let start=stride+1; start<mask.length-stride; start++) {
    const color = mask[start]
    if (!color) continue
    let left=w, top=h, right=0, bottom=0, count=1
    queue[0] = start
    mask[start] = 0
    for (let i=0; i<count; i++) {
      const p = queue[i]
      const x = p%stride-1, y = Math.floor(p/stride)-1
      left = Math.min(left,x)
      right = Math.max(right,x+1)
      top = Math.min(top,y)
      bottom = Math.max(bottom,y+1)
      if (mask[p-1] === color) { mask[p-1]=0; queue[count++]=p-1 }
      if (mask[p+1] === color) { mask[p+1]=0; queue[count++]=p+1 }
      if (mask[p-stride] === color) { mask[p-stride]=0; queue[count++]=p-stride }
      if (mask[p+stride] === color) { mask[p+stride]=0; queue[count++]=p+stride }
    }
    const width = right-left, height = bottom-top
    if (width < 20 || height < 18 || width < height*.35 || width > height*22) continue
    if (count < width*height*.62) continue
    // 尖角只占少量行，按纵向底色覆盖率收回到气泡的直边。
    const solid = x => {
      let n = 0
      for (let y=top; y<bottom; y++) {
        const i = (y*w+x)*4
        if (tone(data[i],data[i+1],data[i+2]) === color) n++
      }
      return n >= height*.58
    }
    while (left<right && !solid(left)) left++
    while (right>left && !solid(right-1)) right--
    if (right-left<20) continue
    const box = {top,bottom,left,right,dark:color===3,role:color===1?'me':'peer'}
    if (!navigationBadge(data,w,box)) boxes.push(box)
  }
  return boxes.sort((a,b) => a.top-b.top || a.left-b.left)
}

function textLines({data,width:w,height:h}, box) {
  const {left,right,top,bottom,dark} = box
  const unit = Math.min(bottom-top,right-left)
  // 多行消息的气泡会变高，但字号和行间距不会一起增大。
  const pad = Math.min(10,Math.max(2,Math.round(unit*.09)))
  const gap = Math.min(7,Math.max(2,Math.round(unit*.065)))
  const lines = []
  let line
  // 边界贴着截图时检查全部像素，避免把半个字当成另一条有效消息。
  for (let y=top+(top ? pad : 0); y<bottom-(bottom===h ? 0 : pad); y++) {
    let first = right, last = left
    for (let x=left+(left ? pad : 0); x<right-(right===w ? 0 : pad); x++) {
      // 正好沿气泡外框裁剪时，绿色圆角外的深色背景不能当成笔画。
      if (Math.min(y-top,bottom-1-y)<2*pad && Math.min(x-left,right-1-x)<2*pad) continue
      const g = data[(y*w+x)*4+1]
      if (dark ? g>115 : g<140) {
        first = Math.min(first,x)
        last = x
      }
    }
    if (first > last) continue
    if (!line || y-line.bottom > gap) {
      line = {left:first, right:last+1, top:y, dark}
      lines.push(line)
    }
    line.left = Math.min(line.left,first)
    line.right = Math.max(line.right,last+1)
    line.bottom = y+1
  }
  if (!lines.length) return []
  const size = Math.max(...lines.map(l=>l.bottom-l.top))
  if (size < 8 || size > unit*.77 || size < Math.min(unit*.19,15)) return []
  if (lines.length===1 && top>0 && bottom<h && size>(bottom-top)*.53) return []
  if (lines.some((l,i)=>i && l.top-lines[i-1].bottom>size)) return []
  // 两个字之间也可能有少量空隙。沿字缝切开时避免把残句当完整句。
  const margin = Math.max(2,Math.round(size*.17))
  const sideMargin = Math.max(2,Math.round(size*.24))
  if (lines[0].top-top < margin || bottom-lines[lines.length-1].bottom < margin) return []
  if (lines.some(l=>l.left-left < sideMargin || right-l.right < sideMargin)) return []
  // 聊天气泡中的文字靠近左内边距，居中的图片按钮、标题栏不满足。
  if (!lines.some(l=>l.left-left <= size*1.9)) return []
  return lines.filter(l=>l.bottom-l.top >= Math.max(7,size*.44) && l.right-l.left>=3)
}
module.exports = { bubbles, textLines }
